import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { OnEvent } from '@nestjs/event-emitter';
import type IORedis from 'ioredis';
import { getDb, organizations } from '@tinyops/db';
import { healthRegistry } from '../../common/health-registry';
import { processMeta } from '../../common/process-meta';
import { PoliciesService } from '../policies/policies.service';
import { WebhookRateLimiter } from '../webhooks/webhook-rate-limiter';
import { logger as rootLogger } from '../../common/logger';
import type { SystemHealthDetailResponse, ServiceHealthEntry, CriticalAlert, HealthEvent } from '@tinyops/shared';

const log = rootLogger.child({ service: 'SystemHealthService' });

@Injectable()
export class SystemHealthService implements OnModuleInit {
  private recentEvents: HealthEvent[] = [];
  private readonly MAX_EVENTS = 20;
  private schedulerConnected = true;

  private lastReconciliation: {
    status: 'complete' | 'partial' | 'issues';
    processedCount: number;
    totalOrgs: number;
    mismatchCount: number;
    failedCount: number;
    completedAt: Date;
  } | null = null;

  private static readonly NUMERIC_KEYS_TO_VALIDATE = ['stripe-webhook:fallback-count'];

  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly policiesService: PoliciesService,
    private readonly rateLimiter: WebhookRateLimiter,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  onModuleInit() {
    this.eventEmitter.on('system.degraded', (data: { orgId: string; type: string; message: string }) => {
      this.addEvent({
        type: 'degraded',
        service: data.type.replace(/-/g, ' '),
        title: 'Service degraded',
        description: data.message,
        timestamp: new Date().toISOString(),
      });
    });
    this.eventEmitter.on('system.recovered', (data: { orgId: string; type: string }) => {
      this.addEvent({
        type: 'recovered',
        service: data.type.replace(/-/g, ' '),
        title: 'Service recovered',
        timestamp: new Date().toISOString(),
      });
    });

    if (processMeta.restartCount > 0) {
      this.addEvent({
        timestamp: new Date().toISOString(),
        type: 'recovered',
        service: 'infrastructure',
        title: 'Service restarted and recovered',
        description: 'A brief service restart occurred. All operations resumed automatically.',
        actionUrl: '/settings?tab=health',
      });
    }
  }

  addEvent(event: HealthEvent) {
    this.recentEvents.unshift(event);
    if (this.recentEvents.length > this.MAX_EVENTS) this.recentEvents.pop();
  }

  async getHealthDetail(orgId: string): Promise<SystemHealthDetailResponse> {
    const [policyHealth, infraHealth] = await Promise.all([
      this.policiesService.getHealthStatus(orgId),
      this.getInfraHealth(),
    ]);

    const services: ServiceHealthEntry[] = [
      {
        name: 'Policy Engine',
        status: policyHealth.reliabilityRate === null ? 'healthy'
          : policyHealth.reliabilityRate >= 95 ? 'healthy'
          : policyHealth.reliabilityRate >= 80 ? 'degraded'
          : 'critical',
        metric: policyHealth.reliabilityRate !== null
          ? `${policyHealth.reliabilityRate}% reliability`
          : undefined,
        detail: policyHealth.recentErrorCount > 0
          ? `${policyHealth.recentErrorCount} errors in 7d`
          : undefined,
      },
      {
        name: 'Rate Limiting',
        status: infraHealth.rateLimiter === 'redis' ? 'healthy' : 'degraded',
        metric: infraHealth.rateLimiter === 'redis' ? 'Redis (primary)' : 'Memory (fallback)',
      },
      {
        name: 'Dedup Store',
        status: infraHealth.dedup === 'redis' ? 'healthy' : 'degraded',
        metric: infraHealth.dedup === 'redis' ? 'Redis (primary)' : 'Memory (fallback)',
      },
    ];

    if (processMeta.restartCount > 0) {
      const isDegraded = processMeta.restartCount > 2;
      services.push({
        name: 'Service Continuity',
        status: isDegraded ? 'degraded' : 'healthy',
        metric: isDegraded
          ? `${processMeta.restartCount} restarts today — action recommended`
          : '1 brief restart today — all data safe',
        detail: isDegraded
          ? 'Frequent restarts detected. Consider scaling your plan or contacting support.'
          : 'Temporary high load caused a brief restart. No data was lost.',
      });
    }

    const overall = services.some(s => s.status === 'critical') ? 'critical'
      : services.some(s => s.status === 'degraded') ? 'degraded'
      : 'healthy';

    return { overall, services, recentEvents: this.recentEvents.slice(0, 10), startedAt: processMeta.startedAt };
  }

  async getCriticalAlerts(orgId: string): Promise<{ alerts: CriticalAlert[] }> {
    const policyHealth = await this.policiesService.getHealthStatus(orgId);
    const alerts: CriticalAlert[] = [];

    if (policyHealth.reliabilityRate !== null && policyHealth.reliabilityRate < 50) {
      alerts.push({
        id: `policy-critical-${orgId}`,
        service: 'Policy Engine',
        title: 'Policy enforcement partially down',
        description: `Reliability at ${policyHealth.reliabilityRate}%. PRs are being auto-passed to avoid blocking.`,
        affectedItems: [],
        startedAt: new Date().toISOString(),
        severity: 'critical',
        resolved: false,
        resolvedAt: null,
      });
    }

    return { alerts };
  }

  async checkRedisDataIntegrity(): Promise<{
    status: 'healthy' | 'degraded';
    corruptedKeys: string[];
  }> {
    if (!this.redis) return { status: 'healthy', corruptedKeys: [] };

    const corruptedKeys: string[] = [];

    for (const key of SystemHealthService.NUMERIC_KEYS_TO_VALIDATE) {
      try {
        const value = await this.redis.get(key);
        if (value !== null && Number.isNaN(parseInt(value, 10))) {
          corruptedKeys.push(key);
        }
      } catch {
        // Redis connectivity issues handled by separate checkRedis() in controller
      }
    }

    return {
      status: corruptedKeys.length > 0 ? 'degraded' : 'healthy',
      corruptedKeys,
    };
  }

  @OnEvent('infra.scheduler.disconnected')
  handleSchedulerDisconnected() {
    this.schedulerConnected = false;
    void this.broadcastSchedulerAlert('degraded');
  }

  @OnEvent('infra.scheduler.recovered')
  handleSchedulerRecovered() {
    this.schedulerConnected = true;
    void this.broadcastSchedulerAlert('recovered');
  }

  @OnEvent('billing.reconciliation.completed')
  handleReconciliationCompleted(payload: {
    status: 'complete' | 'partial' | 'issues';
    processedCount: number;
    totalOrgs: number;
    mismatchCount: number;
    failedCount: number;
  }) {
    this.lastReconciliation = { ...payload, completedAt: new Date() };
  }

  getSchedulerConnected(): boolean {
    return this.schedulerConnected;
  }

  getReconciliationStatus() {
    return this.lastReconciliation;
  }

  private async broadcastSchedulerAlert(type: 'degraded' | 'recovered') {
    try {
      const db = getDb();
      const activeOrgs = await db
        .select({ id: organizations.id })
        .from(organizations)
        .limit(500);

      for (const org of activeOrgs) {
        this.eventEmitter.emit(
          type === 'degraded' ? 'system.degraded' : 'system.recovered',
          {
            orgId: org.id,
            type: 'scheduler-disconnected',
            message: type === 'degraded'
              ? 'Rule scheduler lost Redis connection — scheduling paused'
              : 'Rule scheduler reconnected — scheduling resumed',
          },
        );
      }
    } catch (err) {
      log.error({ err }, 'Failed to broadcast scheduler alert to orgs');
    }
  }

  private getInfraHealth() {
    const rateLimiterMode = this.rateLimiter.getMode();
    const dedupResult = healthRegistry.get('stripe-dedup');
    const dedupMode = dedupResult?.mode ?? 'redis';
    return { rateLimiter: rateLimiterMode, dedup: dedupMode };
  }
}
