import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Queue } from 'bullmq';
import type { ExecutionsService } from '../modules/executions/executions.service';
import type { WebhookPayload } from './webhook-processor.worker';

const RETRY_OPTS = { attempts: 3, backoff: { type: 'custom' } };

describe('WebhookProcessor', () => {
  let processWebhook: typeof import('./webhook-processor.worker').processWebhook;
  let mockRulesQueue: Queue;
  let mockExecutionsService: ExecutionsService;

  beforeEach(async () => {
    vi.clearAllMocks();

    mockRulesQueue = {
      add: vi.fn(),
    } as unknown as Queue;

    mockExecutionsService = {
      findByIdempotencyKey: vi.fn(),
    } as unknown as ExecutionsService;

    const mod = await import('./webhook-processor.worker');
    processWebhook = mod.processWebhook;
  });

  it('processes new webhook and queues rule execution', async () => {
    (mockExecutionsService.findByIdempotencyKey as any).mockResolvedValue(null);

    const webhook: WebhookPayload = {
      ruleId: 'rule-1',
      deliveryId: 'delivery-123',
      event: 'pull_request',
      payload: { action: 'opened', number: 42 },
    };

    const result = await processWebhook(mockRulesQueue, mockExecutionsService, webhook);

    expect(result).toEqual({ processed: true });
    expect(mockExecutionsService.findByIdempotencyKey).toHaveBeenCalledWith('rule-1:delivery-123');
    expect(mockRulesQueue.add).toHaveBeenCalledWith('execute', {
      ruleId: 'rule-1',
      triggerData: { action: 'opened', number: 42 },
      idempotencyKey: 'rule-1:delivery-123',
    }, RETRY_OPTS);
  });

  it('skips duplicate webhook delivery', async () => {
    (mockExecutionsService.findByIdempotencyKey as any).mockResolvedValue({
      id: 'exec-1',
      idempotencyKey: 'rule-1:delivery-123',
    });

    const webhook: WebhookPayload = {
      ruleId: 'rule-1',
      deliveryId: 'delivery-123',
      event: 'pull_request',
      payload: { action: 'opened' },
    };

    const result = await processWebhook(mockRulesQueue, mockExecutionsService, webhook);

    expect(result).toEqual({
      processed: false,
      reason: 'Duplicate delivery, skipped',
    });
    expect(mockExecutionsService.findByIdempotencyKey).toHaveBeenCalledWith('rule-1:delivery-123');
    expect(mockRulesQueue.add).not.toHaveBeenCalled();
  });

  it('generates idempotency key from ruleId and deliveryId', async () => {
    (mockExecutionsService.findByIdempotencyKey as any).mockResolvedValue(null);

    const webhook: WebhookPayload = {
      ruleId: 'rule-abc',
      deliveryId: 'delivery-xyz',
      event: 'push',
      payload: { ref: 'refs/heads/main' },
    };

    await processWebhook(mockRulesQueue, mockExecutionsService, webhook);

    expect(mockExecutionsService.findByIdempotencyKey).toHaveBeenCalledWith('rule-abc:delivery-xyz');
    expect(mockRulesQueue.add).toHaveBeenCalledWith('execute', {
      ruleId: 'rule-abc',
      triggerData: { ref: 'refs/heads/main' },
      idempotencyKey: 'rule-abc:delivery-xyz',
    }, RETRY_OPTS);
  });

  it('preserves payload structure when queueing', async () => {
    (mockExecutionsService.findByIdempotencyKey as any).mockResolvedValue(null);

    const complexPayload = {
      action: 'synchronize',
      pull_request: {
        number: 123,
        title: 'Feature X',
        user: { login: 'dev' },
        labels: [{ name: 'bug' }],
      },
      repository: { name: 'repo' },
    };

    const webhook: WebhookPayload = {
      ruleId: 'rule-2',
      deliveryId: 'delivery-456',
      event: 'pull_request',
      payload: complexPayload,
    };

    await processWebhook(mockRulesQueue, mockExecutionsService, webhook);

    expect(mockRulesQueue.add).toHaveBeenCalledWith('execute', {
      ruleId: 'rule-2',
      triggerData: complexPayload,
      idempotencyKey: 'rule-2:delivery-456',
    }, RETRY_OPTS);
  });

  it('handles webhook with empty payload', async () => {
    (mockExecutionsService.findByIdempotencyKey as any).mockResolvedValue(null);

    const webhook: WebhookPayload = {
      ruleId: 'rule-3',
      deliveryId: 'delivery-789',
      event: 'ping',
      payload: {},
    };

    const result = await processWebhook(mockRulesQueue, mockExecutionsService, webhook);

    expect(result).toEqual({ processed: true });
    expect(mockRulesQueue.add).toHaveBeenCalledWith('execute', {
      ruleId: 'rule-3',
      triggerData: {},
      idempotencyKey: 'rule-3:delivery-789',
    }, RETRY_OPTS);
  });

  it('handles webhook with null payload', async () => {
    (mockExecutionsService.findByIdempotencyKey as any).mockResolvedValue(null);

    const webhook: WebhookPayload = {
      ruleId: 'rule-4',
      deliveryId: 'delivery-null',
      event: 'test',
      payload: null,
    };

    const result = await processWebhook(mockRulesQueue, mockExecutionsService, webhook);

    expect(result).toEqual({ processed: true });
    expect(mockRulesQueue.add).toHaveBeenCalledWith('execute', {
      ruleId: 'rule-4',
      triggerData: null,
      idempotencyKey: 'rule-4:delivery-null',
    }, RETRY_OPTS);
  });

  it('handles multiple webhooks for same rule but different deliveries', async () => {
    (mockExecutionsService.findByIdempotencyKey as any).mockResolvedValue(null);

    const webhook1: WebhookPayload = {
      ruleId: 'rule-5',
      deliveryId: 'delivery-1',
      event: 'push',
      payload: { commit: 'abc' },
    };

    const webhook2: WebhookPayload = {
      ruleId: 'rule-5',
      deliveryId: 'delivery-2',
      event: 'push',
      payload: { commit: 'def' },
    };

    const result1 = await processWebhook(mockRulesQueue, mockExecutionsService, webhook1);
    const result2 = await processWebhook(mockRulesQueue, mockExecutionsService, webhook2);

    expect(result1).toEqual({ processed: true });
    expect(result2).toEqual({ processed: true });
    expect(mockRulesQueue.add).toHaveBeenCalledTimes(2);
    expect(mockRulesQueue.add).toHaveBeenNthCalledWith(1, 'execute', {
      ruleId: 'rule-5',
      triggerData: { commit: 'abc' },
      idempotencyKey: 'rule-5:delivery-1',
    }, RETRY_OPTS);
    expect(mockRulesQueue.add).toHaveBeenNthCalledWith(2, 'execute', {
      ruleId: 'rule-5',
      triggerData: { commit: 'def' },
      idempotencyKey: 'rule-5:delivery-2',
    }, RETRY_OPTS);
  });

  it('handles multiple webhooks for different rules but same deliveryId', async () => {
    (mockExecutionsService.findByIdempotencyKey as any).mockResolvedValue(null);

    const webhook1: WebhookPayload = {
      ruleId: 'rule-6',
      deliveryId: 'shared-delivery',
      event: 'push',
      payload: { commit: 'abc' },
    };

    const webhook2: WebhookPayload = {
      ruleId: 'rule-7',
      deliveryId: 'shared-delivery',
      event: 'push',
      payload: { commit: 'abc' },
    };

    const result1 = await processWebhook(mockRulesQueue, mockExecutionsService, webhook1);
    const result2 = await processWebhook(mockRulesQueue, mockExecutionsService, webhook2);

    expect(result1).toEqual({ processed: true });
    expect(result2).toEqual({ processed: true });
    expect(mockExecutionsService.findByIdempotencyKey).toHaveBeenNthCalledWith(1, 'rule-6:shared-delivery');
    expect(mockExecutionsService.findByIdempotencyKey).toHaveBeenNthCalledWith(2, 'rule-7:shared-delivery');
  });

  it('propagates errors from executionsService', async () => {
    (mockExecutionsService.findByIdempotencyKey as any).mockRejectedValue(
      new Error('Database error'),
    );

    const webhook: WebhookPayload = {
      ruleId: 'rule-8',
      deliveryId: 'delivery-error',
      event: 'push',
      payload: {},
    };

    await expect(processWebhook(mockRulesQueue, mockExecutionsService, webhook)).rejects.toThrow(
      'Database error',
    );
  });

  it('propagates errors from queue.add', async () => {
    (mockExecutionsService.findByIdempotencyKey as any).mockResolvedValue(null);
    (mockRulesQueue.add as any).mockRejectedValue(new Error('Queue is full'));

    const webhook: WebhookPayload = {
      ruleId: 'rule-9',
      deliveryId: 'delivery-queue-error',
      event: 'push',
      payload: {},
    };

    await expect(processWebhook(mockRulesQueue, mockExecutionsService, webhook)).rejects.toThrow(
      'Queue is full',
    );
  });

  it('handles webhook with unknown event type', async () => {
    (mockExecutionsService.findByIdempotencyKey as any).mockResolvedValue(null);

    const webhook: WebhookPayload = {
      ruleId: 'rule-10',
      deliveryId: 'delivery-unknown',
      event: 'unknown_event',
      payload: { custom: 'data' },
    };

    const result = await processWebhook(mockRulesQueue, mockExecutionsService, webhook);

    expect(result).toEqual({ processed: true });
    expect(mockRulesQueue.add).toHaveBeenCalledWith('execute', {
      ruleId: 'rule-10',
      triggerData: { custom: 'data' },
      idempotencyKey: 'rule-10:delivery-unknown',
    }, RETRY_OPTS);
  });
});
