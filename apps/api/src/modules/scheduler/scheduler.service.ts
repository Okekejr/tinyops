import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { parseIntervalMs } from '@tinyops/shared';
import { logger as rootLogger } from '../../common/logger';

const logger = rootLogger.child({ service: 'SchedulerService' });

export interface SchedulableRule {
  id: string;
  trigger: {
    type: 'schedule' | 'webhook' | 'poll';
    cron?: string;
    interval?: string;
  };
}

@Injectable()
export class SchedulerService {
  private rulesQueue: Queue | null = null;

  setQueue(queue: Queue) {
    this.rulesQueue = queue;
  }

  async registerRule(rule: SchedulableRule, oldRule?: SchedulableRule | null): Promise<void> {
    if (!this.rulesQueue) {
      logger.error({ ruleId: rule.id }, 'Rules queue not initialized — schedule registration skipped');
      return;
    }

    try {
      if (oldRule) {
        await this.removeRuleJob(oldRule);
      }

      if (rule.trigger.type === 'schedule' && rule.trigger.cron) {
        await this.rulesQueue.add(
          'execute',
          { ruleId: rule.id },
          { repeat: { pattern: rule.trigger.cron, key: `rule_${rule.id}` } },
        );
      } else if (rule.trigger.type === 'poll' && rule.trigger.interval) {
        const intervalMs = parseIntervalMs(rule.trigger.interval);
        await this.rulesQueue.add(
          'execute',
          { ruleId: rule.id },
          { repeat: { every: intervalMs, key: `rule_${rule.id}` } },
        );
      }
    } catch (error) {
      logger.error({ error: String(error), ruleId: rule.id }, 'Failed to register rule schedule in queue');
      throw error;
    }
  }

  async removeRuleJob(rule: SchedulableRule): Promise<void> {
    if (!this.rulesQueue) {
      logger.warn({ ruleId: rule.id }, 'Rules queue not initialized — cannot remove job');
      return;
    }

    try {
      if (rule.trigger.type === 'schedule' && rule.trigger.cron) {
        await this.rulesQueue.removeRepeatable('execute', {
          pattern: rule.trigger.cron,
          key: `rule_${rule.id}`,
        });
      } else if (rule.trigger.type === 'poll' && rule.trigger.interval) {
        await this.rulesQueue.removeRepeatable('execute', {
          every: parseIntervalMs(rule.trigger.interval),
          key: `rule_${rule.id}`,
        });
      }
    } catch (error) {
      logger.error({ error: String(error), ruleId: rule.id }, 'Failed to remove rule job from queue');
      throw error;
    }
  }
}
