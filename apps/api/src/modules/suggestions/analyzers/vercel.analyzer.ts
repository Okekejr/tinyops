import { Logger } from '@nestjs/common';
import { IntegrationsService } from '../../integrations/integrations.service';
import { ScanSnapshotService } from '../scan-snapshot.service';
import { computeConfidence, confidenceTierLabel } from './confidence';
import type { AnalyzerResult } from './types';

export class VercelAnalyzer {
  private readonly logger = new Logger(VercelAnalyzer.name);

  constructor(
    private readonly integrationsService: IntegrationsService,
    private readonly snapshotService: ScanSnapshotService,
  ) {}

  async analyze(orgId: string): Promise<AnalyzerResult[]> {
    const results: AnalyzerResult[] = [];

    const [billingMtd, billingProjected, deployments] = await Promise.allSettled([
      this.integrationsService.fetchData(orgId, 'vercel', 'billing.mtd') as Promise<number>,
      this.integrationsService.fetchData(orgId, 'vercel', 'billing.projected') as Promise<number>,
      this.integrationsService.fetchData(orgId, 'vercel', 'deployment.list') as Promise<Array<{ state: string; createdAt: string }>>,
    ]);

    const mtd = billingMtd.status === 'fulfilled' ? billingMtd.value : null;
    const projected = billingProjected.status === 'fulfilled' ? billingProjected.value : null;

    if (mtd !== null && typeof mtd === 'number') {
      const prior = await this.snapshotService.getPreviousSnapshot(orgId, 'vercel', 'billing.mtd');
      await this.snapshotService.recordSnapshot(orgId, 'vercel', 'billing.mtd', mtd);

      if (prior && typeof prior.value === 'number' && prior.value > 0) {
        const ratio = mtd / prior.value;
        if (ratio > 2) {
          const confidence = computeConfidence(1, 1);
          results.push({
            source: 'vercel',
            category: 'problem',
            title: `Vercel spend is ${ratio.toFixed(1)}x higher than previous period`,
            description: null,
            reason: `Current month-to-date spend ($${mtd.toFixed(2)}) is significantly higher than the previous snapshot ($${(prior.value as number).toFixed(2)}). This could indicate unexpected traffic or misconfigured deployments.`,
            confidence: Math.min(95, confidence + 20),
            confidenceReason: confidenceTierLabel(Math.min(95, confidence + 20)),
            dataPoints: { currentMtd: mtd, previousMtd: prior.value, ratio },
            evidence: {
              metric: 'billing.mtd',
              value: { current: mtd, previous: prior.value, ratio },
              total: 1,
              timeframe: 'month-to-date',
              scannedAt: new Date().toISOString(),
            },
            suggestedRule: {
              name: 'Alert on Vercel cost spike',
              triggerType: 'schedule',
              triggerConfig: { interval: '1d' },
              conditionConfig: { check: 'billing.mtd', operator: 'gt', value: Math.round(mtd * 0.8) },
              actionConfig: { type: 'notify', channel: 'in_app' },
              targetRepos: [],
              defaultMode: 'shadow',
            },
            deduplicationKey: `vercel:cost_spike:${orgId}`,
          });
        }
      }
    }

    if (projected !== null && typeof projected === 'number' && mtd !== null && typeof mtd === 'number') {
      const prior = await this.snapshotService.getPreviousSnapshot(orgId, 'vercel', 'billing.projected');
      await this.snapshotService.recordSnapshot(orgId, 'vercel', 'billing.projected', projected);

      if (prior && typeof prior.value === 'number' && prior.value > 0) {
        const ratio = projected / prior.value;
        if (ratio > 1.5) {
          const confidence = computeConfidence(1, 2);
          results.push({
            source: 'vercel',
            category: 'optimization',
            title: `Projected Vercel spend is ${Math.round(ratio * 100 - 100)}% above previous month`,
            description: null,
            reason: `Projected spend ($${projected.toFixed(2)}) exceeds previous month's final ($${(prior.value as number).toFixed(2)}) by more than 50%. Review resource usage.`,
            confidence,
            confidenceReason: confidenceTierLabel(confidence),
            dataPoints: { projected, previousFinal: prior.value, ratio },
            evidence: {
              metric: 'billing.projected',
              value: { projected, previousFinal: prior.value },
              total: 1,
              timeframe: 'projected',
              scannedAt: new Date().toISOString(),
            },
            suggestedRule: {
              name: 'Alert on Vercel projected overage',
              triggerType: 'schedule',
              triggerConfig: { interval: '1d' },
              conditionConfig: { check: 'billing.projected', operator: 'gt', value: Math.round(projected * 0.9) },
              actionConfig: { type: 'notify', channel: 'in_app' },
              targetRepos: [],
              defaultMode: 'shadow',
            },
            deduplicationKey: `vercel:projected_overage:${orgId}`,
          });
        }
      }
    }

    if (deployments.status === 'fulfilled' && Array.isArray(deployments.value)) {
      const deploys = deployments.value;
      if (deploys.length >= 5) {
        const failures = deploys.filter((d) => d.state === 'ERROR' || d.state === 'CANCELED');
        const failureRate = failures.length / deploys.length;
        if (failureRate > 0.2) {
          const confidence = computeConfidence(failures.length, deploys.length);
          if (confidence >= 15) {
            results.push({
              source: 'vercel',
              category: 'problem',
              title: `${Math.round(failureRate * 100)}% of recent Vercel deployments failed`,
              description: null,
              reason: `${failures.length} of ${deploys.length} recent deployments failed or were canceled. Investigate build configuration or dependencies.`,
              confidence,
              confidenceReason: confidenceTierLabel(confidence),
              dataPoints: { failureCount: failures.length, totalDeploys: deploys.length, failureRate },
              evidence: {
                metric: 'deploy_failure_rate',
                value: { failures: failures.length, total: deploys.length },
                total: deploys.length,
                timeframe: 'recent',
                scannedAt: new Date().toISOString(),
              },
              suggestedRule: {
                name: 'Alert on Vercel deploy failures',
                triggerType: 'webhook',
                triggerConfig: { event: 'deployment.error' },
                conditionConfig: { check: 'deployment.status', operator: 'eq', value: 'ERROR' },
                actionConfig: { type: 'notify', channel: 'in_app' },
                targetRepos: [],
                defaultMode: 'shadow',
              },
              deduplicationKey: `vercel:deploy_failures:${orgId}`,
            });
          }
        }
      }
    }

    return results;
  }
}
