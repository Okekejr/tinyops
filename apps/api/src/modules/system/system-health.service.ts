import { Injectable, OnModuleInit } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { healthRegistry } from '../../common/health-registry';
import { PoliciesService } from '../policies/policies.service';
import { WebhookRateLimiter } from '../webhooks/webhook-rate-limiter';
import type { SystemHealthDetailResponse, ServiceHealthEntry, CriticalAlert, HealthEvent } from '@tinyops/shared';

@Injectable()
export class SystemHealthService implements OnModuleInit {
  private recentEvents: HealthEvent[] = [];
  private readonly MAX_EVENTS = 20;

  constructor(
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
  }

  private addEvent(event: HealthEvent) {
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

    const overall = services.some(s => s.status === 'critical') ? 'critical'
      : services.some(s => s.status === 'degraded') ? 'degraded'
      : 'healthy';

    return { overall, services, recentEvents: this.recentEvents.slice(0, 10) };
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

  private getInfraHealth() {
    const rateLimiterMode = this.rateLimiter.getMode();
    const dedupResult = healthRegistry.get('stripe-dedup');
    const dedupMode = dedupResult?.mode ?? 'redis';
    return { rateLimiter: rateLimiterMode, dedup: dedupMode };
  }
}
