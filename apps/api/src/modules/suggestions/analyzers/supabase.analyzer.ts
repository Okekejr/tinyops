import { Logger } from '@nestjs/common';
import { IntegrationsService } from '../../integrations/integrations.service';
import { ScanSnapshotService } from '../scan-snapshot.service';
import { computeConfidence, confidenceTierLabel } from './confidence';
import type { AnalyzerResult } from './types';

export class SupabaseAnalyzer {
  private readonly logger = new Logger(SupabaseAnalyzer.name);

  constructor(
    private readonly integrationsService: IntegrationsService,
    private readonly snapshotService: ScanSnapshotService,
  ) {}

  async analyze(orgId: string): Promise<AnalyzerResult[]> {
    const results: AnalyzerResult[] = [];

    const authResult = await this.checkAuthGrowth(orgId);
    if (authResult) results.push(authResult);

    return results;
  }

  private async checkAuthGrowth(orgId: string): Promise<AnalyzerResult | null> {
    let currentCount: number;
    try {
      const raw = await this.integrationsService.fetchData(orgId, 'supabase', 'auth.users_count');
      if (typeof raw !== 'number') return null;
      currentCount = raw;
    } catch {
      return null;
    }

    const prior = await this.snapshotService.getPreviousSnapshot(orgId, 'supabase', 'auth.users_count');
    await this.snapshotService.recordSnapshot(orgId, 'supabase', 'auth.users_count', currentCount);

    if (!prior || typeof prior.value !== 'number' || prior.value === 0) return null;

    const growthRate = (currentCount - prior.value) / prior.value;
    if (growthRate <= 0.4) return null;

    const confidence = computeConfidence(1, 2);

    return {
      source: 'supabase',
      category: 'optimization',
      title: `Auth users grew ${Math.round(growthRate * 100)}% since last scan`,
      description: null,
      reason: `Auth user count increased from ${prior.value} to ${currentCount}. Rapid growth may require scaling your auth setup or monitoring for abuse.`,
      confidence,
      confidenceReason: confidenceTierLabel(confidence),
      dataPoints: { currentCount, previousCount: prior.value, growthRate },
      evidence: {
        metric: 'auth.users_count',
        value: { current: currentCount, previous: prior.value },
        total: currentCount,
        timeframe: 'since_last_scan',
        scannedAt: new Date().toISOString(),
      },
      suggestedRule: {
        name: 'Monitor auth user growth',
        triggerType: 'schedule',
        triggerConfig: { interval: '1d' },
        conditionConfig: { check: 'auth.users_count', operator: 'gt', value: Math.round(currentCount * 1.5) },
        actionConfig: { type: 'notify', channel: 'in_app' },
        targetRepos: [],
        defaultMode: 'shadow',
      },
      deduplicationKey: `supabase:auth_growth:${orgId}`,
    };
  }
}
