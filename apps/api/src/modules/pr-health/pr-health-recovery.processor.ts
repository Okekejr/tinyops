import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { PrHealthService } from './pr-health.service';
import { FailedOperationsService } from '../system/failed-operations.service';
import { logger } from '../../common/logger';
import { FAILED_OP_CATEGORIES, FAILED_OP_OPERATIONS } from '@tinyops/shared';

@Processor('pr-health-recovery', { concurrency: 1 })
export class PrHealthRecoveryProcessor extends WorkerHost {
  constructor(
    private readonly prHealthService: PrHealthService,
    private readonly failedOperationsService: FailedOperationsService,
  ) {
    super();
  }

  async process(_job: Job): Promise<void> {
    const degradedOrgs = await this.prHealthService.getDegradedOrgs();

    for (const org of degradedOrgs) {
      try {
        const result = await this.prHealthService.attemptAutoRecovery(org.id);
        if (result.recovered) {
          logger.info({ orgId: org.id }, 'PR Health auto-recovery succeeded');
        } else if (result.reason === 'max_attempts_reached') {
          logger.error({ orgId: org.id }, 'PR Health recovery exhausted all attempts');
        } else if (result.reason !== 'already_recovered') {
          logger.debug({ orgId: org.id, reason: result.reason }, 'PR Health auto-recovery skipped/failed');
        }
      } catch (err) {
        logger.error({ err, orgId: org.id }, 'PR Health auto-recovery threw unexpected error');
        void this.failedOperationsService.record({
          orgId: org.id,
          category: FAILED_OP_CATEGORIES.RECOVERY,
          operation: FAILED_OP_OPERATIONS.AUTO_RECOVERY,
          severity: 'critical',
          title: 'PR Health auto-recovery failed',
          detail: `Auto-recovery threw an unexpected error for org ${org.id}.`,
          context: { error: String(err) },
          retryable: 'no',
        });
      }
    }
  }
}
