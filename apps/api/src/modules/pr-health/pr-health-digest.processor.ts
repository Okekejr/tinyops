import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { PrHealthDigestService } from './pr-health-digest.service';
import { logger } from '../../common/logger';

@Processor('pr-health-digest', { concurrency: 1 })
export class PrHealthDigestProcessor extends WorkerHost {
  constructor(private readonly digestService: PrHealthDigestService) {
    super();
  }

  async process(_job: Job): Promise<void> {
    logger.info('Running PR Health daily digest');
    const result = await this.digestService.sendDigestsForAllOrgs();
    logger.info({ processed: result.processed }, 'PR Health digest complete');
  }
}
