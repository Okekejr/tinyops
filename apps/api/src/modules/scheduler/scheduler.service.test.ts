import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SchedulerService, type SchedulableRule } from './scheduler.service';

function createMockQueue() {
  return {
    add: vi.fn().mockResolvedValue(undefined),
    removeRepeatable: vi.fn().mockResolvedValue(undefined),
  };
}

function createMockRedis() {
  return { on: vi.fn() };
}

function createMockEventEmitter() {
  return { emit: vi.fn() };
}

describe('SchedulerService', () => {
  let scheduler: SchedulerService;
  let mockQueue: ReturnType<typeof createMockQueue>;
  let mockRedis: ReturnType<typeof createMockRedis>;

  beforeEach(() => {
    scheduler = new SchedulerService(createMockEventEmitter() as never);
    mockQueue = createMockQueue();
    mockRedis = createMockRedis();
    scheduler.setQueue(mockQueue as never, mockRedis as never);
  });

  it('registers schedule rule with cron pattern', async () => {
    const rule: SchedulableRule = {
      id: 'r1',
      trigger: { type: 'schedule', cron: '0 9 * * *' },
    };
    await scheduler.registerRule(rule);
    expect(mockQueue.add).toHaveBeenCalledWith(
      'execute',
      { ruleId: 'r1' },
      { repeat: { pattern: '0 9 * * *', key: 'rule_r1' }, attempts: 3, backoff: { type: 'custom' } },
    );
  });

  it('registers poll rule with interval', async () => {
    const rule: SchedulableRule = {
      id: 'r2',
      trigger: { type: 'poll', interval: '1h' },
    };
    await scheduler.registerRule(rule);
    expect(mockQueue.add).toHaveBeenCalledWith(
      'execute',
      { ruleId: 'r2' },
      { repeat: { every: 3_600_000, key: 'rule_r2' }, attempts: 3, backoff: { type: 'custom' } },
    );
  });

  it('does not add job for webhook trigger', async () => {
    const rule: SchedulableRule = {
      id: 'r3',
      trigger: { type: 'webhook' },
    };
    await scheduler.registerRule(rule);
    expect(mockQueue.add).not.toHaveBeenCalled();
  });

  it('removes old rule before registering new one on update', async () => {
    const oldRule: SchedulableRule = {
      id: 'r1',
      trigger: { type: 'schedule', cron: '0 9 * * *' },
    };
    const newRule: SchedulableRule = {
      id: 'r1',
      trigger: { type: 'schedule', cron: '0 10 * * *' },
    };
    await scheduler.registerRule(newRule, oldRule);

    expect(mockQueue.removeRepeatable).toHaveBeenCalledWith('execute', {
      pattern: '0 9 * * *',
      key: 'rule_r1',
    });
    expect(mockQueue.add).toHaveBeenCalledWith(
      'execute',
      { ruleId: 'r1' },
      { repeat: { pattern: '0 10 * * *', key: 'rule_r1' }, attempts: 3, backoff: { type: 'custom' } },
    );
  });

  it('removes poll rule job correctly', async () => {
    const rule: SchedulableRule = {
      id: 'r4',
      trigger: { type: 'poll', interval: '30m' },
    };
    await scheduler.removeRuleJob(rule);
    expect(mockQueue.removeRepeatable).toHaveBeenCalledWith('execute', {
      every: 1_800_000,
      key: 'rule_r4',
    });
  });

  it('handles no queue gracefully', async () => {
    const noQueueScheduler = new SchedulerService(createMockEventEmitter() as never);
    const rule: SchedulableRule = {
      id: 'r5',
      trigger: { type: 'schedule', cron: '0 9 * * *' },
    };
    await expect(noQueueScheduler.registerRule(rule)).resolves.toBeUndefined();
  });
});
