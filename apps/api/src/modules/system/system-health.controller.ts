import { Controller, Get, Inject, Query, Req, UseGuards } from '@nestjs/common';
import type IORedis from 'ioredis';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { WebhookRateLimiter } from '../webhooks/webhook-rate-limiter';
import { WebhookDeliveriesService } from '../webhooks/webhook-deliveries.service';
import { PolicyWebhookService } from '../policies/policy-webhook.service';
import { SystemHealthService } from './system-health.service';
import { ProcessorHeartbeatService } from '../notifications/processor-heartbeat.service';
import { SuppressionService } from '../notifications/suppression.service';
import { SessionService } from '../auth/session.service';
import { ExecutionsService } from '../executions/executions.service';
import { getDb, getPoolStats, rules, executions, policyWebhookDeliveries, approvals } from '@tinyops/db';
import { eq, and, ne, gte, lt, inArray, sql } from 'drizzle-orm';
import type { SystemHealthResponse, ComponentHealth, WebhookHealthStats, OpsHealthWithWorkerResponse } from '@tinyops/shared';
import { healthRegistry } from '../../common/health-registry';
import { cacheRegistry } from '../../common/cache-registry';
import { appConfig, getConfigValidation } from '../../common/app-config';

const DB_PROBE_TIMEOUT_MS = 3_000;

@Controller('api/system')
export class SystemHealthController {
  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly rateLimiter: WebhookRateLimiter,
    private readonly deliveriesService: WebhookDeliveriesService,
    private readonly policyWebhookService: PolicyWebhookService,
    private readonly systemHealthService: SystemHealthService,
    private readonly sessionService: SessionService,
    private readonly heartbeatService: ProcessorHeartbeatService,
    private readonly suppressionService: SuppressionService,
    private readonly executionsService: ExecutionsService,
  ) {}

  @Get('health')
  @UseGuards(JwtGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async getHealth(): Promise<SystemHealthResponse> {
    const [redisStatus, dbStatus, dataIntegrity] = await Promise.all([
      this.checkRedis(),
      this.checkDatabase(),
      this.systemHealthService.checkRedisDataIntegrity(),
    ]);

    const poolStats = getPoolStats();

    const dedupHealth = healthRegistry.get('stripe-dedup');

    return {
      redis: redisStatus,
      queue: redisStatus,
      database: dbStatus,
      pool: {
        maxPerPool: poolStats.maxPerPool,
        totalMax: poolStats.totalMax,
        peakConcurrentQueries: poolStats.peakConcurrentQueries,
      },
      rateLimiter: this.rateLimiter.getMode(),
      policyRateLimiter: this.policyWebhookService.getRateLimiterMode(),
      policyRateLimiterFlapping: this.policyWebhookService.isFlapping,
      dedup: { mode: dedupHealth?.mode ?? 'redis' },
      redisDataIntegrity: dataIntegrity,
      timestamp: new Date().toISOString(),
    };
  }

  @Get('webhook-health-stats')
  @UseGuards(JwtGuard, OrgGuard)
  async getWebhookHealthStats(
    @Req() req: AuthenticatedRequest,
    @Query('period') period?: string,
  ): Promise<WebhookHealthStats> {
    const validPeriod = ['24h', '7d', '30d'].includes(period ?? '') ? period as '24h' | '7d' | '30d' : '7d';
    return this.deliveriesService.getHealthStats(req.user.orgId, validPeriod);
  }

  @Get('health/ops')
  @UseGuards(JwtGuard, OrgGuard)
  async getOpsHealth(@Req() req: AuthenticatedRequest): Promise<OpsHealthWithWorkerResponse> {
    const db = getDb();
    const orgId = req.user.orgId;
    const WORKER_STALE_THRESHOLD_MS = 120_000;

    const [[schedulerHealth], [execHealth], [policyHealth], [approvalHealth], cleanupHealth, workerLastBeat] = await Promise.all([
      db.select({
        total: sql<number>`count(*)::int`,
        failed: sql<number>`count(*) filter (where ${rules.schedulerStatus} = 'registration_failed')::int`,
        pending: sql<number>`count(*) filter (where ${rules.schedulerStatus} = 'pending_registration')::int`,
      }).from(rules).where(and(eq(rules.orgId, orgId), ne(rules.mode, 'disabled'))),

      db.select({ timeouts: sql<number>`count(*)::int` })
        .from(executions)
        .where(and(
          eq(executions.orgId, orgId),
          eq(executions.status, 'timeout'),
          gte(executions.completedAt, new Date(Date.now() - 24 * 60 * 60 * 1000)),
        )),

      db.select({ stale: sql<number>`count(*)::int` })
        .from(policyWebhookDeliveries)
        .where(and(
          eq(policyWebhookDeliveries.orgId, orgId),
          inArray(policyWebhookDeliveries.evalStatus, ['evaluating', 'retrying']),
          lt(policyWebhookDeliveries.receivedAt, new Date(Date.now() - 2 * 60 * 1000)),
        )),

      db.select({ pendingRetries: sql<number>`count(*)::int` })
        .from(approvals)
        .where(and(
          eq(approvals.orgId, orgId),
          inArray(approvals.status, ['approved_execution_failed', 'retrying']),
        )),

      this.sessionService.getCleanupHealth(),
      this.redis?.get('processor:heartbeat:rules-worker') ?? Promise.resolve(null),
    ]);

    const parsed = workerLastBeat !== null ? Number(workerLastBeat) : NaN;
    const isValidBeat = !Number.isNaN(parsed);
    const workerAlive = isValidBeat && (Date.now() - parsed) < WORKER_STALE_THRESHOLD_MS;
    const workerField = {
      alive: workerAlive,
      lastBeatAt: isValidBeat ? new Date(parsed).toISOString() : null,
      staleThresholdMs: WORKER_STALE_THRESHOLD_MS,
    };

    const total = schedulerHealth?.total ?? 0;
    const failed = schedulerHealth?.failed ?? 0;
    const pending = schedulerHealth?.pending ?? 0;
    const timeouts = execHealth?.timeouts ?? 0;
    const stale = policyHealth?.stale ?? 0;
    const pendingRetries = approvalHealth?.pendingRetries ?? 0;
    const sessionsIndicator = {
      status: (cleanupHealth.status === 'operational' ? 'healthy'
        : cleanupHealth.status === 'delayed' ? 'degraded'
        : 'healthy') as 'healthy' | 'degraded' | 'failing',
      metric: cleanupHealth.lastCleaned !== null
        ? `${cleanupHealth.lastCleaned} cleaned`
        : 'Scheduled',
      attentionCount: cleanupHealth.timedOut ? 1 : 0,
    };

    const schedulerConnected = this.systemHealthService.getSchedulerConnected();

    if (total === 0) {
      return {
        scheduler: { status: 'healthy', metric: 'No rules yet', attentionCount: 0 },
        executions: { status: 'healthy', metric: 'No activity', attentionCount: 0 },
        policies: { status: stale > 0 ? 'failing' : 'healthy', metric: `${stale} stale`, attentionCount: stale },
        approvals: { status: pendingRetries > 0 ? 'degraded' : 'healthy', metric: `${pendingRetries} pending`, attentionCount: pendingRetries },
        sessions: sessionsIndicator,
        worker: workerField,
        schedulerConnected,
      };
    }

    return {
      scheduler: {
        status: !schedulerConnected ? 'failing' : failed > 0 ? 'failing' : pending > 0 ? 'degraded' : 'healthy',
        metric: !schedulerConnected
          ? 'Disconnected — reconnecting'
          : failed > 0
          ? `${failed} failed, ${total - failed - pending} active`
          : pending > 0
          ? `${pending} activating, ${total - pending} active`
          : `${total}/${total} active`,
        attentionCount: !schedulerConnected ? total : failed + pending,
      },
      executions: {
        status: timeouts > 5 ? 'failing' : timeouts > 0 ? 'degraded' : 'healthy',
        metric: `${timeouts} timeout${timeouts !== 1 ? 's' : ''} (24h)`,
        attentionCount: timeouts,
      },
      policies: {
        status: stale > 0 ? 'failing' : 'healthy',
        metric: `${stale} stale`,
        attentionCount: stale,
      },
      approvals: {
        status: pendingRetries > 0 ? 'degraded' : 'healthy',
        metric: `${pendingRetries} pending retr${pendingRetries !== 1 ? 'ies' : 'y'}`,
        attentionCount: pendingRetries,
      },
      sessions: sessionsIndicator,
      worker: workerField,
      schedulerConnected,
    };
  }

  @Get('health/detail')
  @UseGuards(JwtGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async getSystemHealthDetail(@Req() req: AuthenticatedRequest) {
    return this.systemHealthService.getHealthDetail(req.user.orgId);
  }

  @Get('critical-alerts')
  @UseGuards(JwtGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async getCriticalAlerts(@Req() req: AuthenticatedRequest) {
    return this.systemHealthService.getCriticalAlerts(req.user.orgId);
  }

  @Get('health/combined')
  @UseGuards(JwtGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async getCombinedHealth(@Req() req: AuthenticatedRequest) {
    const [systemResult, processorResult, reliabilityResult] = await Promise.allSettled([
      this.systemHealthService.getHealthDetail(req.user.orgId),
      this.heartbeatService.getHealth(),
      this.executionsService.getReliabilityStats(req.user.orgId, 7),
    ]);
    const systemDetail = systemResult.status === 'fulfilled' ? systemResult.value : { overall: 'unknown', services: [], recentEvents: [] };
    const processorHealth = processorResult.status === 'fulfilled' ? processorResult.value : {};
    const suppression = this.suppressionService.getHealthStatus();
    const reliabilityStats = reliabilityResult.status === 'fulfilled' ? reliabilityResult.value : { totalCount: 0, successCount: 0 };
    const reliability = {
      score: reliabilityStats.totalCount > 0
        ? Math.round((reliabilityStats.successCount / reliabilityStats.totalCount) * 10000) / 100
        : null,
      successCount: reliabilityStats.successCount,
      totalCount: reliabilityStats.totalCount,
      periodDays: 7,
    };
    const schedulerConnected = this.systemHealthService.getSchedulerConnected();
    const reconciliation = this.systemHealthService.getReconciliationStatus();
    return { ...systemDetail, processorHealth, suppression, reliability, schedulerConnected, reconciliation };
  }

  @Get('health/infrastructure')
  @UseGuards(JwtGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async getInfrastructureHealth() {
    return this.systemHealthService.getInfrastructureHealth();
  }

  @Get('cache-stats')
  @UseGuards(JwtGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  getCacheStats() {
    return cacheRegistry.getAllStats();
  }

  @Get('health/config')
  @UseGuards(JwtGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async getConfigHealth() {
    return {
      billing: {
        configured: appConfig.isStripeConfigured,
        checks: [
          { name: 'STRIPE_SECRET_KEY', status: appConfig.isStripeConfigured ? 'valid' : 'missing' },
          { name: 'STRIPE_WEBHOOK_SECRET', status: appConfig.isStripeConfigured ? 'valid' : 'missing' },
        ],
      },
      email: {
        configured: appConfig.isEmailConfigured,
        checks: [
          { name: 'Email provider', status: appConfig.isEmailConfigured ? 'valid' : 'missing' },
        ],
      },
      storage: {
        configured: appConfig.isStorageConfigured,
        checks: [
          { name: 'R2 storage', status: appConfig.isStorageConfigured ? 'valid' : 'missing' },
        ],
      },
      redis: {
        configured: !!appConfig.redisUrl,
        checks: [
          { name: 'REDIS_URL', status: appConfig.redisUrl ? 'valid' : 'missing' },
        ],
      },
      warnings: getConfigValidation().warnings,
      validatedAt: new Date().toISOString(),
    };
  }

  private async checkRedis(): Promise<ComponentHealth> {
    if (!this.redis) return 'unavailable';
    try {
      await this.redis.ping();
      return 'healthy';
    } catch {
      return 'degraded';
    }
  }

  private async checkDatabase(): Promise<ComponentHealth> {
    const start = Date.now();
    let timeout: ReturnType<typeof setTimeout>;
    try {
      await Promise.race([
        getDb().execute(sql`SELECT 1`),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error('DB probe timeout')), DB_PROBE_TIMEOUT_MS);
        }),
      ]);
      return Date.now() - start > 1000 ? 'degraded' : 'healthy';
    } catch {
      return 'unavailable';
    } finally {
      clearTimeout(timeout!);
    }
  }
}
