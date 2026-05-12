import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import type IORedis from 'ioredis';
import { SessionService } from './session.service';
import { QUEUE_NAMES } from '../../common/queue-config';

const CLEANUP_TIMEOUT_MS = 300_000;
const MAX_ITERATIONS = 50;

@Processor(QUEUE_NAMES.SESSION_CLEANUP)
export class SessionCleanupProcessor extends WorkerHost {
  private readonly logger = new Logger(SessionCleanupProcessor.name);

  constructor(
    private readonly sessionService: SessionService,
    @Inject('REDIS') private readonly redis: IORedis | null,
  ) {
    super();
  }

  async process(_job: Job): Promise<void> {
    let totalCleaned = 0;
    let batchCount: number;
    let iterations = 0;
    const deadline = Date.now() + CLEANUP_TIMEOUT_MS;

    do {
      batchCount = await this.sessionService.cleanupOldSessions();
      totalCleaned += batchCount;
      iterations++;
    } while (
      batchCount >= 10_000 &&
      Date.now() < deadline &&
      iterations < MAX_ITERATIONS
    );

    const hitTimeout = Date.now() >= deadline;
    const hitLimit = iterations >= MAX_ITERATIONS;

    if (hitTimeout || hitLimit) {
      this.logger.error(
        `Session cleanup exited early: ${hitTimeout ? 'timeout' : 'iteration limit'}. ` +
        `Cleaned ${totalCleaned} sessions in ${iterations} batches.`,
      );
    } else {
      this.logger.log(`Cleaned up ${totalCleaned} expired sessions in ${iterations} batches`);
    }

    if (this.redis) {
      await this.redis.set(
        'session-cleanup:last-run',
        JSON.stringify({
          completedAt: Date.now(),
          cleaned: totalCleaned,
          iterations,
          timedOut: hitTimeout,
          hitLimit,
        }),
        'EX',
        90_000,
      ).catch((err) => this.logger.error({ err }, 'Failed to write cleanup metrics to Redis'));
    }
  }
}
