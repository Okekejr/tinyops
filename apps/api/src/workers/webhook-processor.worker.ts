import { Queue, type ConnectionOptions } from 'bullmq';
import type { ExecutionsService } from '../modules/executions/executions.service';

export interface WebhookPayload {
  ruleId: string;
  deliveryId: string;
  event: string;
  payload: unknown;
}

export async function processWebhook(
  rulesQueue: Queue,
  executionsService: ExecutionsService,
  webhook: WebhookPayload,
): Promise<{ processed: boolean; reason?: string }> {
  const idempotencyKey = `${webhook.ruleId}:${webhook.deliveryId}`;

  const existing = await executionsService.findByIdempotencyKey(idempotencyKey);
  if (existing) {
    return { processed: false, reason: 'Duplicate delivery, skipped' };
  }

  await rulesQueue.add('execute', {
    ruleId: webhook.ruleId,
    triggerData: webhook.payload,
    idempotencyKey,
  }, {
    attempts: 3,
    backoff: { type: 'custom' },
  });

  return { processed: true };
}
