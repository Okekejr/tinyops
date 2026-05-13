import { Processor, WorkerHost } from '@nestjs/bullmq';
import { InjectQueue } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { SchedulerService } from '../scheduler/scheduler.service';
import { getDb, rules } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { logger } from '../../common/logger';
import { QUEUE_NAMES } from '../../common/queue-config';

const log = logger.child({ service: 'SchedulerRetryProcessor' });

@Processor(QUEUE_NAMES.SCHEDULER_RETRIES, { concurrency: 3 })
export class SchedulerRetryProcessor extends WorkerHost {
  constructor(
    private readonly scheduler: SchedulerService,
    @InjectQueue(QUEUE_NAMES.SCHEDULER_RETRIES) private readonly retryQueue: Queue,
    @InjectQueue(QUEUE_NAMES.NOTIFICATION_TRIGGERS) private readonly triggerQueue: Queue,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    const { ruleId, orgId, trigger, attempt, maxAttempts, ruleName } = job.data;

    try {
      await this.scheduler.registerRule({ id: ruleId, trigger });
      const db = getDb();
      await db.update(rules).set({
        schedulerStatus: 'registered',
        schedulerLastVerifiedAt: new Date(),
      }).where(eq(rules.id, ruleId));
      log.info({ ruleId, attempt }, 'Scheduler registration recovered on retry');

      await this.triggerQueue.add('rule-recovered', {
        type: 'rule_recovered',
        orgId,
        ruleId,
        ruleName: ruleName ?? 'a rule',
        previousStatus: 'registration_failed',
      }, { attempts: 1, removeOnComplete: { count: 10 }, removeOnFail: { count: 10 } })
        .catch((err) => log.error({ err, ruleId }, 'Failed to queue rule recovery notification'));
    } catch (error) {
      if (attempt < maxAttempts) {
        const delay = Math.pow(2, attempt) * 10_000;
        await this.retryQueue.add('scheduler-retry', {
          ...job.data,
          attempt: attempt + 1,
        }, { delay, attempts: 1, removeOnComplete: { count: 20 }, removeOnFail: { count: 10 } });
        log.info({ ruleId, attempt, nextDelay: delay }, 'Scheduling next retry attempt');
      } else {
        log.error({ ruleId, attempt, error: String(error) }, 'Scheduler registration retries exhausted');
        await this.triggerQueue.add('scheduler-registration-failed', {
          type: 'scheduler_registration_failed',
          orgId,
          ruleId,
          ruleName: ruleName ?? 'a rule',
        }, { delay: 5 * 60 * 1000, attempts: 1, removeOnComplete: { count: 10 }, removeOnFail: { count: 10 } })
          .catch((err) => log.error({ err, ruleId }, 'Failed to queue scheduler failure notification'));
      }
    }
  }
}
