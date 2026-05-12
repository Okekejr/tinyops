import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { PrHealthService } from './pr-health.service';
import { FailedOperationsService } from '../system/failed-operations.service';
import { SystemEventListener } from '../notifications/system-event.listener';
import { logger } from '../../common/logger';
import { FAILED_OP_CATEGORIES, FAILED_OP_OPERATIONS } from '@tinyops/shared';
import { QUEUE_NAMES } from '../../common/queue-config';

@Processor(QUEUE_NAMES.PR_HEALTH_RECOVERY, { concurrency: 1 })
export class PrHealthRecoveryProcessor extends WorkerHost {
  constructor(
    private readonly prHealthService: PrHealthService,
    private readonly failedOperationsService: FailedOperationsService,
    private readonly systemEventListener: SystemEventListener,
  ) {
    super();
  }

  async process(_job: Job): Promise<void> {
    const WALL_CLOCK_TIMEOUT_MS = 5 * 60 * 1000;
    const startTime = Date.now();
    const degradedOrgs = await this.prHealthService.getDegradedOrgs();

    let processed = 0;
    let recovered = 0;

    for (const org of degradedOrgs) {
      if (Date.now() - startTime > WALL_CLOCK_TIMEOUT_MS) {
        logger.warn(
          { processed, remaining: degradedOrgs.length - processed, elapsed: Date.now() - startTime },
          'PR Health recovery hit wall-clock timeout — stopping',
        );
        break;
      }

      try {
        const result = await this.prHealthService.attemptAutoRecovery(org.id);
        if (result.recovered) {
          recovered++;
          logger.info({ orgId: org.id }, 'PR Health auto-recovery succeeded');
        } else if (result.reason === 'max_attempts_reached') {
          logger.error({ orgId: org.id }, 'PR Health recovery exhausted all attempts');
          void this.systemEventListener.onRecoveryStalled(org.id, org.recoveryAttempts ?? 0)
            .catch(e => logger.error({ error: String(e), orgId: org.id }, 'Failed to send recovery stalled notification'));
        } else if (result.reason !== 'already_recovered') {
          logger.debug({ orgId: org.id, reason: result.reason }, 'PR Health auto-recovery skipped/failed');
        }
        processed++;
      } catch (err) {
        logger.error({ err, orgId: org.id }, 'PR Health auto-recovery threw unexpected error');
        await this.failedOperationsService.record({
          orgId: org.id,
          category: FAILED_OP_CATEGORIES.RECOVERY,
          operation: FAILED_OP_OPERATIONS.AUTO_RECOVERY,
          severity: 'critical',
          title: 'PR Health auto-recovery failed',
          detail: `Auto-recovery threw an unexpected error for org ${org.id}.`,
          context: { error: String(err) },
          retryable: 'no',
        }).catch(e => logger.error({ error: String(e), orgId: org.id }, 'Failed to record failed operation'));
        processed++;
      }
    }

    logger.info({ processed, recovered, total: degradedOrgs.length, durationMs: Date.now() - startTime }, 'Recovery processor run complete');
  }
}
