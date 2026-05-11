import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ExecutorService, StoredRule } from '../modules/engine/executor.service';

const mockChildLogger = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

const mockLogger = {
  child: vi.fn(() => mockChildLogger),
};

vi.mock('../common/logger', () => ({
  logger: mockLogger,
}));

describe('RuleExecutorWorker', () => {
  let createRuleExecutorWorker: typeof import('./rule-executor.worker').createRuleExecutorWorker;
  let mockExecutorService: ExecutorService;
  let mockFindRule: vi.Mock<[string], Promise<StoredRule | null>>;

  beforeEach(async () => {
    vi.clearAllMocks();

    mockExecutorService = {
      executeRule: vi.fn(),
    } as unknown as ExecutorService;

    mockFindRule = vi.fn();

    const mod = await import('./rule-executor.worker');
    createRuleExecutorWorker = mod.createRuleExecutorWorker;
  });

  it('creates worker with correct configuration', () => {
    const connection = { host: 'localhost', port: 6379 };
    const worker = createRuleExecutorWorker(connection, mockExecutorService, mockFindRule);

    expect(worker).toBeDefined();
    expect(worker.name).toBe('rules');

    worker.close();
  });

  it('executes rule when found', async () => {
    const connection = { host: 'localhost', port: 6379 };
    const rule: StoredRule = {
      id: 'rule-1',
      orgId: 'org-1',
      name: 'Test Rule',
      conditionConfig: { type: 'always' },
      actionConfig: { type: 'log', message: 'test' },
    };

    mockFindRule.mockResolvedValue(rule);

    const worker = createRuleExecutorWorker(connection, mockExecutorService, mockFindRule);

    const processor = (worker as any).processFn;
    const job = {
      id: 'job-1',
      data: {
        ruleId: 'rule-1',
        triggerData: { pr: 42 },
      },
    };

    await processor(job);

    expect(mockFindRule).toHaveBeenCalledWith('rule-1');
    expect(mockExecutorService.executeRule).toHaveBeenCalledWith(rule, { pr: 42 });

    worker.close();
  });

  it('does not execute when rule not found', async () => {
    const connection = { host: 'localhost', port: 6379 };
    mockFindRule.mockResolvedValue(null);

    const worker = createRuleExecutorWorker(connection, mockExecutorService, mockFindRule);

    const processor = (worker as any).processFn;
    const job = {
      id: 'job-1',
      data: {
        ruleId: 'nonexistent',
        triggerData: { pr: 42 },
      },
    };

    await processor(job);

    expect(mockFindRule).toHaveBeenCalledWith('nonexistent');
    expect(mockExecutorService.executeRule).not.toHaveBeenCalled();

    worker.close();
  });

  it('passes triggerData correctly to executor', async () => {
    const connection = { host: 'localhost', port: 6379 };
    const rule: StoredRule = {
      id: 'rule-2',
      orgId: 'org-1',
      name: 'PR Rule',
      conditionConfig: { type: 'always' },
      actionConfig: { type: 'slack', message: 'PR opened' },
    };

    const triggerData = {
      action: 'opened',
      pull_request: {
        number: 123,
        title: 'Feature X',
      },
    };

    mockFindRule.mockResolvedValue(rule);

    const worker = createRuleExecutorWorker(connection, mockExecutorService, mockFindRule);

    const processor = (worker as any).processFn;
    const job = {
      id: 'job-2',
      data: {
        ruleId: 'rule-2',
        triggerData,
      },
    };

    await processor(job);

    expect(mockExecutorService.executeRule).toHaveBeenCalledWith(rule, triggerData);

    worker.close();
  });

  it('handles executor service errors', async () => {
    const connection = { host: 'localhost', port: 6379 };
    const rule: StoredRule = {
      id: 'rule-3',
      orgId: 'org-1',
      name: 'Failing Rule',
      conditionConfig: { type: 'always' },
      actionConfig: { type: 'log', message: 'test' },
    };

    mockFindRule.mockResolvedValue(rule);
    mockExecutorService.executeRule = vi.fn().mockRejectedValue(new Error('Execution failed'));

    const worker = createRuleExecutorWorker(connection, mockExecutorService, mockFindRule);

    const processor = (worker as any).processFn;
    const job = {
      id: 'job-3',
      data: {
        ruleId: 'rule-3',
        triggerData: {},
      },
    };

    await expect(processor(job)).rejects.toThrow('Execution failed');

    worker.close();
  });

  it('logs error when job fails', () => {
    const connection = { host: 'localhost', port: 6379 };
    const worker = createRuleExecutorWorker(connection, mockExecutorService, mockFindRule);

    const error = new Error('Job processing failed');
    const job = { id: 'job-fail' };

    worker.emit('failed', job, error);

    expect(mockChildLogger.error).toHaveBeenCalledWith(
      { jobId: 'job-fail', err: error },
      'Rule execution job failed',
    );

    worker.close();
  });

  it('respects concurrency and rate limiter configuration', () => {
    const connection = { host: 'localhost', port: 6379 };
    const worker = createRuleExecutorWorker(connection, mockExecutorService, mockFindRule);

    expect(worker).toBeDefined();
    expect((worker as any).opts.concurrency).toBe(10);
    expect((worker as any).opts.limiter).toEqual({
      max: 100,
      duration: 60_000,
    });

    worker.close();
  });

  it('handles multiple concurrent jobs', async () => {
    const connection = { host: 'localhost', port: 6379 };
    const rules: StoredRule[] = [
      {
        id: 'rule-1',
        orgId: 'org-1',
        name: 'Rule 1',
        conditionConfig: { type: 'always' },
        actionConfig: { type: 'log', message: 'test1' },
      },
      {
        id: 'rule-2',
        orgId: 'org-1',
        name: 'Rule 2',
        conditionConfig: { type: 'always' },
        actionConfig: { type: 'log', message: 'test2' },
      },
    ];

    mockFindRule
      .mockResolvedValueOnce(rules[0])
      .mockResolvedValueOnce(rules[1]);

    const worker = createRuleExecutorWorker(connection, mockExecutorService, mockFindRule);

    const processor = (worker as any).processFn;
    const jobs = [
      { id: 'job-1', data: { ruleId: 'rule-1', triggerData: {} } },
      { id: 'job-2', data: { ruleId: 'rule-2', triggerData: {} } },
    ];

    await Promise.all(jobs.map(job => processor(job)));

    expect(mockFindRule).toHaveBeenCalledTimes(2);
    expect(mockExecutorService.executeRule).toHaveBeenCalledTimes(2);

    worker.close();
  });

  it('handles missing ruleId in job data gracefully', async () => {
    const connection = { host: 'localhost', port: 6379 };
    const worker = createRuleExecutorWorker(connection, mockExecutorService, mockFindRule);

    const processor = (worker as any).processFn;
    const job = {
      id: 'job-missing',
      data: {
        triggerData: { pr: 42 },
      },
    };

    // Should call findRule with undefined and return null
    mockFindRule.mockResolvedValue(null);

    await processor(job);

    expect(mockFindRule).toHaveBeenCalledWith(undefined);
    expect(mockExecutorService.executeRule).not.toHaveBeenCalled();

    worker.close();
  });
});
