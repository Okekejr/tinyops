import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { eq } from 'drizzle-orm';
import { getDb, organizations } from '@tinyops/db';
import { logger } from '../../common/logger';
import { QUEUE_NAMES, CRON_PATTERNS, JOB_RETENTION, BATCH_SIZES } from '../../common/queue-config';

@Injectable()
export class SuggestionsScanScheduler implements OnModuleInit {
  constructor(
    @InjectQueue(QUEUE_NAMES.SUGGESTIONS_SCAN) private readonly scanQueue: Queue,
  ) {}

  async onModuleInit() {
    const existing = await this.scanQueue.getRepeatableJobs();
    const managedNames = [
      'suggestions-scan-hourly',
      'suggestions-scan-daily',
      'suggestions-scan-weekly',
      'suggestions-expiry',
      'suggestions-unsnooze',
      'scan-snapshots-cleanup',
    ];

    for (const job of existing) {
      if (managedNames.includes(job.name)) {
        await this.scanQueue.removeRepeatableByKey(job.key);
      }
    }

    await this.scanQueue.add('suggestions-scan-hourly', {}, {
      repeat: { pattern: CRON_PATTERNS.SUGGESTIONS_SCAN_HOURLY },
      removeOnComplete: { count: JOB_RETENTION.SHORT_COMPLETE },
      removeOnFail: { count: JOB_RETENTION.SHORT_FAIL },
    });

    await this.scanQueue.add('suggestions-scan-daily', {}, {
      repeat: { pattern: CRON_PATTERNS.SUGGESTIONS_SCAN_DAILY },
      removeOnComplete: { count: JOB_RETENTION.SHORT_COMPLETE },
      removeOnFail: { count: JOB_RETENTION.SHORT_FAIL },
    });

    await this.scanQueue.add('suggestions-scan-weekly', {}, {
      repeat: { pattern: CRON_PATTERNS.SUGGESTIONS_SCAN_WEEKLY },
      removeOnComplete: { count: JOB_RETENTION.SHORT_COMPLETE },
      removeOnFail: { count: JOB_RETENTION.SHORT_FAIL },
    });

    await this.scanQueue.add('suggestions-expiry', {}, {
      repeat: { pattern: '0 * * * *' },
      removeOnComplete: { count: JOB_RETENTION.SHORT_COMPLETE },
      removeOnFail: { count: JOB_RETENTION.SHORT_FAIL },
    });

    await this.scanQueue.add('suggestions-unsnooze', {}, {
      repeat: { pattern: '*/15 * * * *' },
      removeOnComplete: { count: JOB_RETENTION.SHORT_COMPLETE },
      removeOnFail: { count: JOB_RETENTION.SHORT_FAIL },
    });

    await this.scanQueue.add('scan-snapshots-cleanup', {}, {
      repeat: { pattern: '0 5 * * *' },
      removeOnComplete: { count: JOB_RETENTION.LONG_COMPLETE },
      removeOnFail: { count: JOB_RETENTION.LONG_FAIL },
    });

    logger.info('Suggestions scan crons registered (hourly/daily/weekly + cleanup)');
  }

  async enqueueOrgScans(plan: string, trigger: 'periodic'): Promise<number> {
    const db = getDb();
    let offset = 0;
    let totalEnqueued = 0;

    while (true) {
      const orgs = await db
        .select({ id: organizations.id })
        .from(organizations)
        .where(eq(organizations.plan, plan))
        .limit(BATCH_SIZES.SUGGESTIONS_SCAN_ORG_BATCH)
        .offset(offset);

      if (orgs.length === 0) break;

      await Promise.all(
        orgs.map((org, i) =>
          this.scanQueue.add(
            'scan-org',
            { orgId: org.id, trigger },
            { delay: (totalEnqueued + i) * 5000 },
          ),
        ),
      );

      totalEnqueued += orgs.length;
      offset += BATCH_SIZES.SUGGESTIONS_SCAN_ORG_BATCH;
    }

    return totalEnqueued;
  }
}
