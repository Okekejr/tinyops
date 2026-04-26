import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { parseIntervalMs } from '@tinyops/shared';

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
    if (!this.rulesQueue) return;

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
  }

  async removeRuleJob(rule: SchedulableRule): Promise<void> {
    if (!this.rulesQueue) return;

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
  }
}
