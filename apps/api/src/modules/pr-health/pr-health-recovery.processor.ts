import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { PrHealthService } from './pr-health.service';
import { logger } from '../../common/logger';

@Processor('pr-health-recovery', { concurrency: 1 })
export class PrHealthRecoveryProcessor extends WorkerHost {
  constructor(private readonly prHealthService: PrHealthService) {
    super();
  }

  async process(_job: Job): Promise<void> {
    const degradedOrgs = await this.prHealthService.getDegradedOrgs();

    for (const org of degradedOrgs) {
      const result = await this.prHealthService.attemptAutoRecovery(org.id);
      if (result.recovered) {
        logger.info({ orgId: org.id }, 'PR Health auto-recovery succeeded');
      } else if (result.reason !== 'max_attempts_reached' && result.reason !== 'already_recovered') {
        logger.debug({ orgId: org.id, reason: result.reason }, 'PR Health auto-recovery skipped/failed');
      }
    }
  }
}
