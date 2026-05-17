import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { getDb, organizations } from '@tinyops/db';
import { PLAN_LIMITS } from '@tinyops/shared';
import type { SuggestionTrigger } from '@tinyops/shared';
import { QUEUE_NAMES, TIMEOUTS } from '../../common/queue-config';
import { SuggestionsScanService } from './suggestions-scan.service';
import { SuggestionsScanScheduler } from './suggestions-scan.scheduler';
import { SuggestionsService } from './suggestions.service';
import { ScanSnapshotService } from './scan-snapshot.service';

interface ScanJobData {
  orgId: string;
  trigger: SuggestionTrigger;
}

const PERIODIC_PLAN_MAP: Record<string, string[]> = {
  'suggestions-scan-hourly': ['business'],
  'suggestions-scan-daily': ['team', 'business'],
  'suggestions-scan-weekly': ['pro', 'team', 'business'],
};

@Processor(QUEUE_NAMES.SUGGESTIONS_SCAN, { concurrency: 2, lockDuration: TIMEOUTS.SUGGESTIONS_SCAN_LOCK_DURATION_MS })
export class SuggestionsScanProcessor extends WorkerHost {
  private readonly logger = new Logger(SuggestionsScanProcessor.name);

  constructor(
    private readonly scanService: SuggestionsScanService,
    private readonly scheduler: SuggestionsScanScheduler,
    private readonly suggestionsService: SuggestionsService,
    private readonly snapshotService: ScanSnapshotService,
  ) {
    super();
  }

  async process(job: Job<ScanJobData>): Promise<void> {
    if (job.name === 'suggestions-expiry') {
      const expired = await this.suggestionsService.expireStale();
      if (expired > 0) this.logger.log(`Expired ${expired} stale suggestions`);
      return;
    }

    if (job.name === 'suggestions-unsnooze') {
      const unsnoozed = await this.suggestionsService.unsnoozeDue();
      if (unsnoozed > 0) this.logger.log(`Unsnoozed ${unsnoozed} suggestions`);
      return;
    }

    if (job.name === 'scan-snapshots-cleanup') {
      this.logger.log('Scan snapshots cleanup not yet implemented');
      return;
    }

    const plans = PERIODIC_PLAN_MAP[job.name];
    if (plans) {
      let totalEnqueued = 0;
      for (const plan of plans) {
        const count = await this.scheduler.enqueueOrgScans(plan, 'periodic');
        totalEnqueued += count;
      }
      this.logger.log(`${job.name}: enqueued ${totalEnqueued} org scans`);
      return;
    }

    const { orgId, trigger } = job.data;
    if (!orgId) {
      this.logger.warn(`Job ${job.id} missing orgId, skipping`);
      return;
    }

    const db = getDb();
    const [org] = await db
      .select({ plan: organizations.plan })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    if (!org) {
      this.logger.warn(`Org ${orgId} not found, skipping scan`);
      return;
    }

    const plan = (org.plan ?? 'free') as keyof typeof PLAN_LIMITS;
    const planLimits = PLAN_LIMITS[plan];
    if (!planLimits) return;

    if (trigger === 'periodic' && planLimits.scanFrequency === 'onboard_only') {
      this.logger.debug(`Org ${orgId} on free plan, skipping periodic scan`);
      return;
    }

    const start = Date.now();
    try {
      const results = await this.scanService.scanOrg(orgId, trigger);
      const duration = Date.now() - start;
      this.logger.log({
        orgId,
        trigger,
        newSuggestions: results.length,
        duration,
      }, 'Suggestion scan complete');
    } catch (err) {
      const duration = Date.now() - start;
      this.logger.error({
        orgId,
        trigger,
        duration,
        error: (err as Error).message,
      }, 'Suggestion scan failed');
      throw err;
    }
  }
}
