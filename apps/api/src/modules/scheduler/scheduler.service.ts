import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Queue } from 'bullmq';
import type IORedis from 'ioredis';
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
  private redisConnected = false;

  constructor(private readonly eventEmitter: EventEmitter2) {}

  setQueue(queue: Queue, redis: IORedis) {
    this.rulesQueue = queue;
    this.redisConnected = true;

    redis.on('close', () => {
      this.redisConnected = false;
      this.eventEmitter.emit('infra.scheduler.disconnected', {
        timestamp: new Date().toISOString(),
      });
    });

    redis.on('ready', () => {
      if (!this.redisConnected) {
        this.redisConnected = true;
        this.eventEmitter.emit('infra.scheduler.recovered', {
          timestamp: new Date().toISOString(),
        });
      }
    });
  }

  isQueueConnected(): boolean {
    return this.rulesQueue !== null && this.redisConnected;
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
          { repeat: { pattern: rule.trigger.cron, key: `rule_${rule.id}` }, attempts: 3, backoff: { type: 'custom' } },
        );
      } else if (rule.trigger.type === 'poll' && rule.trigger.interval) {
        const intervalMs = parseIntervalMs(rule.trigger.interval);
        await this.rulesQueue.add(
          'execute',
          { ruleId: rule.id },
          { repeat: { every: intervalMs, key: `rule_${rule.id}` }, attempts: 3, backoff: { type: 'custom' } },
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
