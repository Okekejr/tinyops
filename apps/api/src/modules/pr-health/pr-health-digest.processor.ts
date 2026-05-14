import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { PrHealthDigestService } from './pr-health-digest.service';
import { logger } from '../../common/logger';
import { QUEUE_NAMES } from '../../common/queue-config';

@Processor(QUEUE_NAMES.PR_HEALTH_DIGEST, { concurrency: 1 })
export class PrHealthDigestProcessor extends WorkerHost {
  constructor(private readonly digestService: PrHealthDigestService) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name === 'digest-retry') {
      const data = job.data;
      if (!data || !Array.isArray(data.orgEntries) || data.orgEntries.length === 0) {
        logger.error({ jobId: job.id, data }, 'Invalid digest-retry job payload — skipping');
        return;
      }
      const orgEntries = data.orgEntries as [string, string][];
      logger.info({ orgCount: orgEntries.length }, 'Running PR Health digest retry for skipped orgs');
      const result = await this.digestService.sendDigestsForOrgs(orgEntries);
      logger.info({ processed: result.processed, failed: result.failed }, 'PR Health digest retry complete');
      return;
    }

    logger.info('Running PR Health daily digest');
    const result = await this.digestService.sendDigestsForAllOrgs();
    logger.info({ processed: result.processed, failed: result.failed }, 'PR Health digest complete');
  }
}
