import { Injectable, Inject, HttpStatus } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { EventEmitter2 } from '@nestjs/event-emitter';
import IORedis from 'ioredis';
import { PackSettingsService, type DeploySafetyConfig } from '../packs/pack-settings.service';
import { HealthCheckService } from './health-check.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RecipientResolver } from '../notifications/recipient-resolver';
import { AuditWriterService } from '../../common/services/audit-writer.service';
import { AppException } from '../../common/app-exception';
import { DEPLOY_SAFETY_PACK_ID, YAML_UNSAFE_PATTERN, RULE_MODES, normalizeSlackChannel, SLACK_CHANNEL_PATTERN } from '@tinyops/shared';
import { logger as rootLogger } from '../../common/logger';
import { QUEUE_NAMES } from '../../common/queue-config';

const log = rootLogger.child({ service: 'DeploySafetyService' });

const ROLLBACK_RATE_KEY_PREFIX = 'rollback:rate:';
const ROLLBACK_COOLDOWN_SECONDS = 300;
const ROLLBACK_COOLDOWN_MS = ROLLBACK_COOLDOWN_SECONDS * 1000;
const MAX_FALLBACK_ENTRIES = 1000;
const HYSTERESIS_MS = 60_000;
const THROTTLE_LOG_MS = 60_000;

export type RollbackRateLimitMode = 'redis' | 'memory-fallback';

interface RuleCompletedEvent {
  ruleId: string;
  orgId: string;
  packId: string | null;
  mode: string;
  triggerData: unknown;
}

@Injectable()
export class DeploySafetyService {
  private readonly fallbackTimestamps = new Map<string, number>();
  private readonly degradedOrgs = new Map<string, number>();
  private usingFallback = false;
  private redisRestoredAt = 0;
  private fallbackLoggedAt = 0;

  constructor(
    private readonly packSettingsService: PackSettingsService,
    private readonly healthCheckService: HealthCheckService,
    private readonly integrationsService: IntegrationsService,
    private readonly notificationsService: NotificationsService,
    private readonly recipientResolver: RecipientResolver,
    private readonly auditWriter: AuditWriterService,
    @InjectQueue(QUEUE_NAMES.DEPLOY_HEALTH_CHECKS) private readonly healthQueue: Queue,
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  @OnEvent('rule.execution.completed', { async: true })
  async handleRuleCompleted(payload: RuleCompletedEvent): Promise<void> {
    if (payload.packId !== DEPLOY_SAFETY_PACK_ID) return;
    if (payload.mode === RULE_MODES.SHADOW) return;

    const config = await this.packSettingsService.getConfig<DeploySafetyConfig>(
      payload.orgId,
      DEPLOY_SAFETY_PACK_ID,
    );
    if (!config.healthUrl) return;

    const triggerData = payload.triggerData as Record<string, unknown> | undefined;
    const headCommit = triggerData?.head_commit as Record<string, unknown> | undefined;
    const repo = triggerData?.repository as Record<string, unknown> | undefined;

    try {
      await this.healthQueue.add(
        'check',
        {
          orgId: payload.orgId,
          ruleId: payload.ruleId,
          executionId: '',
          healthUrl: config.healthUrl,
          deployCommit: (headCommit?.id as string)?.slice(0, 7) ?? 'unknown',
          deployAuthor: (headCommit?.author as Record<string, unknown>)?.name ?? 'unknown',
          repo: (repo?.full_name as string) ?? 'unknown',
          slackChannel: config.slackChannel ?? 'deploys',
          attempt: 0,
          maxAttempts: 3,
        },
        {
          delay: (config.delayMinutes ?? 5) * 60 * 1000,
          jobId: `health:${payload.orgId}:${Date.now()}`,
          removeOnComplete: { count: 200 },
          removeOnFail: { count: 500 },
        },
      );
      log.info({ orgId: payload.orgId, delayMinutes: config.delayMinutes ?? 5 }, 'Health check enqueued');
    } catch (err) {
      log.error({ err, orgId: payload.orgId, repo: (repo?.full_name as string) ?? 'unknown' }, 'Failed to enqueue health check — deploy will not be verified');
      await this.redis?.set(`health-check-skipped:${payload.orgId}`, '1', 'EX', 3600).catch(() => void 0);
      this.notifyHealthCheckSkipped(payload.orgId, (repo?.full_name as string) ?? 'unknown', (headCommit?.id as string)?.slice(0, 7) ?? 'unknown');
    }
  }

  async getPackConfig(orgId: string): Promise<DeploySafetyConfig> {
    return this.packSettingsService.getConfig<DeploySafetyConfig>(orgId, DEPLOY_SAFETY_PACK_ID);
  }

  async updatePackConfig(orgId: string, config: DeploySafetyConfig): Promise<Record<string, unknown>> {
    if (config.healthUrl) {
      await this.healthCheckService.validateUrl(config.healthUrl);
    }

    if (config.delayMinutes != null && (config.delayMinutes < 1 || config.delayMinutes > 30)) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Delay must be between 1 and 30 minutes',
        status: HttpStatus.BAD_REQUEST,
      });
    }

    for (const [key, value] of Object.entries(config)) {
      if (typeof value !== 'string') continue;

      if (key === 'slackChannel') {
        const normalized = normalizeSlackChannel(value);
        if (!SLACK_CHANNEL_PATTERN.test(normalized)) {
          throw new AppException({
            code: 'VALIDATION_FAILED',
            message: 'Slack channel names can only contain lowercase letters, numbers, hyphens, underscores, and dots (e.g. deploys, ops-alerts, team.notifications)',
            status: HttpStatus.BAD_REQUEST,
          });
        }
        (config as Record<string, unknown>)[key] = normalized;
        continue;
      }

      if (['deployBranch', 'vercelProject'].includes(key)) {
        if (YAML_UNSAFE_PATTERN.test(value)) {
          throw new AppException({
            code: 'VALIDATION_FAILED',
            message: `${key} contains invalid characters (newlines, quotes, or YAML special characters are not allowed)`,
            status: HttpStatus.BAD_REQUEST,
          });
        }
      }
    }

    return this.packSettingsService.updateConfig(orgId, DEPLOY_SAFETY_PACK_ID, config as Record<string, unknown>);
  }

  async triggerRollback(orgId: string, project: string, userId: string): Promise<{
    success: boolean;
    data?: { deploymentId: string; url: string; note: string };
    error?: string;
    code?: 'ROLLBACK_COOLDOWN';
    retryAfterSeconds?: number;
  }> {
    const rateLimitResult = await this.checkRollbackRateLimit(orgId);
    if (!rateLimitResult.allowed) {
      return {
        success: false,
        error: 'A rollback was triggered recently. Please wait 5 minutes between rollback attempts.',
        code: 'ROLLBACK_COOLDOWN' as const,
        retryAfterSeconds: rateLimitResult.retryAfterSeconds,
      };
    }

    const result = await this.integrationsService.executeAction(orgId, 'vercel', 'rollback', { project });

    this.auditWriter.write({
      orgId,
      actorId: userId,
      action: 'rollback',
      resourceType: 'deploy-safety',
      resourceId: project,
      resourceName: project,
      metadata: { result, rateLimitMode: rateLimitResult.mode },
    }).catch((err) => {
      log.error({ err, orgId, project }, 'Failed to write audit for rollback — rollback itself succeeded');
    });

    if (!result.success) {
      return { success: false, error: result.error ?? 'Rollback failed' };
    }

    try {
      await this.integrationsService.executeAction(orgId, 'slack', 'send_message', {
        channel: (await this.getPackConfig(orgId)).slackChannel ?? 'deploys',
        message: `Rollback triggered for ${project} by a team member. Previous version is rebuilding (~2-3 min).`,
      });
    } catch (err) {
      log.error({ err, orgId, project }, 'Failed to send Slack notification for rollback');
    }

    const data = result.data as Record<string, unknown> | undefined;
    return {
      success: true,
      data: {
        deploymentId: (data?.deploymentId as string) ?? '',
        url: (data?.url as string) ?? '',
        note: (data?.note as string) ?? 'Rebuild in progress',
      },
    };
  }

  async testHealthEndpoint(url: string): Promise<{
    healthy: boolean;
    statusCode: number | null;
    responseTimeMs: number;
    error?: string;
    bodyPreview?: string;
  }> {
    return this.healthCheckService.check(url, 10_000);
  }

  async getHealthCheckStatus(orgId: string): Promise<{
    status: 'healthy' | 'unhealthy' | 'checking' | 'skipped' | 'not_configured';
    lastCheckedAt: string | null;
    lastHealthyAt: string | null;
    responseTimeMs: number | null;
    statusCode: number | null;
    endpoint: string | null;
    failureReason?: string;
  }> {
    const config = await this.packSettingsService.getConfig<DeploySafetyConfig>(orgId, DEPLOY_SAFETY_PACK_ID);
    if (!config.healthUrl) {
      return { status: 'not_configured', lastCheckedAt: null, lastHealthyAt: null, responseTimeMs: null, statusCode: null, endpoint: null };
    }

    const skipped = await this.redis?.get(`health-check-skipped:${orgId}`).catch(() => null);
    if (skipped) {
      return { status: 'skipped', lastCheckedAt: null, lastHealthyAt: null, responseTimeMs: null, statusCode: null, endpoint: config.healthUrl, failureReason: 'enqueue_failed' };
    }

    const lastResult = await this.redis?.get(`health-check-result:${orgId}`).catch(() => null);
    if (!lastResult) {
      const waiting = await this.healthQueue.getJobCounts('waiting', 'delayed');
      if ((waiting.waiting ?? 0) + (waiting.delayed ?? 0) > 0) {
        return { status: 'checking', lastCheckedAt: null, lastHealthyAt: null, responseTimeMs: null, statusCode: null, endpoint: config.healthUrl };
      }
      return { status: 'not_configured', lastCheckedAt: null, lastHealthyAt: null, responseTimeMs: null, statusCode: null, endpoint: config.healthUrl };
    }

    try {
      const result = JSON.parse(lastResult) as Record<string, unknown>;
      const healthy = result.healthy === true;
      const checkedAt = typeof result.checkedAt === 'string' ? result.checkedAt : null;

      const HEALTH_STALENESS_MS = 600_000; // 10 minutes — accounts for 5-min delay + check time + retries
      if (checkedAt && Date.now() - new Date(checkedAt).getTime() > HEALTH_STALENESS_MS) {
        return {
          status: 'checking',
          lastCheckedAt: checkedAt,
          lastHealthyAt: healthy ? checkedAt : (typeof result.lastHealthyAt === 'string' ? result.lastHealthyAt : null),
          responseTimeMs: null,
          statusCode: null,
          endpoint: config.healthUrl,
        };
      }

      return {
        status: healthy ? 'healthy' : 'unhealthy',
        lastCheckedAt: checkedAt,
        lastHealthyAt: healthy
          ? checkedAt
          : (typeof result.lastHealthyAt === 'string' ? result.lastHealthyAt : null),
        responseTimeMs: typeof result.responseTimeMs === 'number' ? result.responseTimeMs : null,
        statusCode: typeof result.statusCode === 'number' ? result.statusCode : null,
        endpoint: config.healthUrl,
        ...(healthy ? {} : { failureReason: typeof result.error === 'string' ? result.error : 'unhealthy_response' }),
      };
    } catch {
      log.warn({ orgId }, 'Failed to parse health-check result from Redis — reporting as checking');
      return { status: 'checking', lastCheckedAt: null, lastHealthyAt: null, responseTimeMs: null, statusCode: null, endpoint: config.healthUrl };
    }
  }

  private notifyHealthCheckSkipped(orgId: string, repo: string, commit: string): void {
    this.recipientResolver.resolve(orgId, 'deploy_safety').then((recipients) => {
      return this.notificationsService.notify({
        orgId,
        category: 'deploy_safety',
        title: 'Deploy verification was skipped',
        body: `Your latest deployment to ${repo} (${commit}) went live, but we could not verify it is working correctly. The automatic health check was skipped. Your app may be fine — check your site manually to confirm.`,
        actionUrl: '/deploy-safety',
        resourceType: 'deploy_safety',
        resourceId: `health-skip:${orgId}:${commit}`,
        severity: 'warning',
        recipients,
        suppressionKey: `health-skip:${orgId}:${commit}`,
        suppressionWindowMs: 30 * 60 * 1000,
      });
    }).catch((err) => {
      log.error({ err, orgId }, 'Failed to send health-check-skipped notification');
    });
  }

  private async checkRollbackRateLimit(orgId: string): Promise<{
    allowed: boolean;
    retryAfterSeconds: number;
    mode: RollbackRateLimitMode;
  }> {
    if (!this.redis) {
      return this.checkFallback(orgId);
    }

    try {
      const rateKey = `${ROLLBACK_RATE_KEY_PREFIX}${orgId}`;
      const acquired = await this.redis.set(rateKey, '1', 'EX', ROLLBACK_COOLDOWN_SECONDS, 'NX');

      if (!acquired) {
        let retryAfterSeconds = ROLLBACK_COOLDOWN_SECONDS;
        try {
          const pttl = await this.redis.pttl(rateKey);
          if (pttl > 0) retryAfterSeconds = Math.ceil(pttl / 1000);
        } catch {
          // PTTL fetch failed — use conservative full cooldown rather than bypassing
        }
        return { allowed: false, retryAfterSeconds, mode: 'redis' };
      }

      this.evictIfFull();
      this.fallbackTimestamps.set(orgId, Date.now());

      if (this.usingFallback) {
        const now = Date.now();
        if (!this.redisRestoredAt) {
          this.redisRestoredAt = now;
        }
        if (now - this.redisRestoredAt >= HYSTERESIS_MS) {
          this.usingFallback = false;
          this.redisRestoredAt = 0;
          this.fallbackTimestamps.clear();
          this.degradedOrgs.clear();
          this.eventEmitter.emit('system.recovered', {
            orgId,
            type: 'deploy-safety-rate-limiter-recovered',
          });
        }
      }

      return { allowed: true, retryAfterSeconds: 0, mode: 'redis' };
    } catch (err) {
      log.warn({ err, orgId }, 'Redis rate-limit check failed — using in-memory fallback');
      return this.checkFallback(orgId);
    }
  }

  private checkFallback(orgId: string): {
    allowed: boolean;
    retryAfterSeconds: number;
    mode: RollbackRateLimitMode;
  } {
    if (!this.usingFallback) {
      this.usingFallback = true;
      this.redisRestoredAt = 0;
    }

    this.logFallbackOnce();
    this.emitDegradedForOrg(orgId);
    this.evictIfFull();

    const now = Date.now();
    const lastRollback = this.fallbackTimestamps.get(orgId);

    if (lastRollback !== undefined && now - lastRollback < ROLLBACK_COOLDOWN_MS) {
      const elapsed = now - lastRollback;
      const retryAfterSeconds = Math.ceil((ROLLBACK_COOLDOWN_MS - elapsed) / 1000);
      return { allowed: false, retryAfterSeconds, mode: 'memory-fallback' };
    }

    this.fallbackTimestamps.set(orgId, now);
    return { allowed: true, retryAfterSeconds: 0, mode: 'memory-fallback' };
  }

  private evictIfFull(): void {
    if (this.fallbackTimestamps.size >= MAX_FALLBACK_ENTRIES) {
      const oldest = this.fallbackTimestamps.keys().next().value;
      if (oldest) this.fallbackTimestamps.delete(oldest);
    }
  }

  private logFallbackOnce(): void {
    const now = Date.now();
    if (now - this.fallbackLoggedAt > THROTTLE_LOG_MS) {
      log.warn('Deploy-safety rate limiter using in-memory fallback — Redis unavailable');
      this.fallbackLoggedAt = now;
    }
  }

  private emitDegradedForOrg(orgId: string): void {
    const now = Date.now();
    const lastEmitted = this.degradedOrgs.get(orgId) ?? 0;
    if (now - lastEmitted <= THROTTLE_LOG_MS) return;

    if (this.degradedOrgs.size >= MAX_FALLBACK_ENTRIES) {
      const oldest = this.degradedOrgs.keys().next().value;
      if (oldest) this.degradedOrgs.delete(oldest);
    }

    this.degradedOrgs.set(orgId, now);
    this.eventEmitter.emit('system.degraded', {
      orgId,
      type: 'deploy-safety-rate-limiter-degraded',
      message: 'Deploy-safety rate limiting is using in-memory fallback. Rollback cooldowns are still enforced. This resolves automatically when Redis recovers.',
    });
  }
}
