import { Injectable } from '@nestjs/common';
import { healthRegistry } from '../../common/health-registry';
import { PoliciesService } from '../policies/policies.service';
import { WebhookRateLimiter } from '../webhooks/webhook-rate-limiter';
import type { SystemHealthDetailResponse, ServiceHealthEntry, CriticalAlert } from '@tinyops/shared';

@Injectable()
export class SystemHealthService {
  constructor(
    private readonly policiesService: PoliciesService,
    private readonly rateLimiter: WebhookRateLimiter,
  ) {}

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

    return { overall, services, recentEvents: [] };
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
