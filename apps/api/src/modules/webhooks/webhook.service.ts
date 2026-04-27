import { Injectable, Inject, forwardRef } from '@nestjs/common';
import { randomUUID, timingSafeEqual, createHmac } from 'crypto';
import { Queue } from 'bullmq';
import { RulesService } from '../rules/rules.service';
import { WebhookDeliveriesService } from './webhook-deliveries.service';
import { WebhookRateLimiter } from './webhook-rate-limiter';
import { ExecutionsService } from '../executions/executions.service';
import { processWebhook } from '../../workers/webhook-processor.worker';

const MAX_PAYLOAD_BYTES = 256 * 1024;

interface ReceiveWebhookParams {
  ruleId: string;
  secret: string;
  headers: Record<string, string>;
  body: unknown;
  bodySize: number;
  rawBody?: Buffer;
  sourceIp: string;
}

export interface WebhookResponse {
  statusCode: number;
  body: Record<string, unknown>;
}

@Injectable()
export class WebhookService {
  private rulesQueue: Queue | null = null;

  constructor(
    @Inject(forwardRef(() => RulesService))
    private readonly rulesService: RulesService,
    private readonly deliveriesService: WebhookDeliveriesService,
    private readonly rateLimiter: WebhookRateLimiter,
    private readonly executionsService: ExecutionsService,
  ) {}

  setQueue(queue: Queue) {
    this.rulesQueue = queue;
  }

  async receiveWebhook(params: ReceiveWebhookParams): Promise<WebhookResponse> {
    const { ruleId, secret, headers, body, bodySize, rawBody, sourceIp } = params;
    const contentType = (headers['content-type'] ?? '').toLowerCase();
    const requestId = headers['x-request-id'] ?? randomUUID();

    const baseDelivery = {
      ruleId,
      requestHeaders: headers,
      requestBody: body ?? {},
      requestBodySize: bodySize,
      sourceIp,
      requestId,
      executionId: null,
    };

    if (
      !contentType.includes('application/json') &&
      !contentType.includes('application/x-www-form-urlencoded')
    ) {
      await this.deliveriesService.create({
        ...baseDelivery,
        status: 'rejected',
        statusCode: 415,
        rejectReason: 'Unsupported content type',
      });
      return {
        statusCode: 415,
        body: {
          error:
            'Unsupported content type. Send application/json or application/x-www-form-urlencoded',
        },
      };
    }

    if (bodySize > MAX_PAYLOAD_BYTES) {
      await this.deliveriesService.create({
        ...baseDelivery,
        status: 'rejected',
        statusCode: 413,
        rejectReason: `Payload too large: ${bodySize} bytes`,
      });
      return {
        statusCode: 413,
        body: { error: 'Payload too large', maxBytes: MAX_PAYLOAD_BYTES },
      };
    }

    const rule = await this.rulesService.findById(ruleId);
    if (!rule || !rule.webhookSecret) {
      await this.deliveriesService.create({
        ...baseDelivery,
        status: 'rejected',
        statusCode: 401,
        rejectReason: 'Rule not found',
      });
      return {
        statusCode: 401,
        body: {
          error: 'Unauthorized. Verify the X-Webhook-Secret header value.',
          header: 'X-Webhook-Secret',
        },
      };
    }

    const previousSecretValid =
      rule.previousWebhookSecret &&
      rule.previousSecretExpiresAt &&
      new Date(rule.previousSecretExpiresAt) > new Date();

    if (
      !this.safeCompare(secret, rule.webhookSecret) &&
      !(previousSecretValid && this.safeCompare(secret, rule.previousWebhookSecret!))
    ) {
      await this.deliveriesService.create({
        ...baseDelivery,
        status: 'rejected',
        statusCode: 401,
        rejectReason: 'Invalid webhook secret',
      });
      return {
        statusCode: 401,
        body: {
          error: 'Unauthorized. Verify the X-Webhook-Secret header value.',
          header: 'X-Webhook-Secret',
        },
      };
    }

    if (rule.hmacSecret) {
      const signatureHeader =
        headers['x-signature-256'] ??
        headers['x-hub-signature-256'] ??
        headers['stripe-signature'];

      if (!signatureHeader) {
        await this.deliveriesService.create({
          ...baseDelivery,
          status: 'rejected',
          statusCode: 401,
          rejectReason: 'Missing signature header (HMAC enabled)',
        });
        return {
          statusCode: 401,
          body: {
            error: 'Missing signature. HMAC verification is enabled for this rule.',
            headers: ['X-Signature-256', 'X-Hub-Signature-256', 'Stripe-Signature'],
          },
        };
      }

      const hmacInput = rawBody ?? Buffer.from(JSON.stringify(body ?? {}));
      const expectedSignature = createHmac('sha256', rule.hmacSecret)
        .update(hmacInput)
        .digest('hex');

      const signatureValue = signatureHeader.startsWith('sha256=')
        ? signatureHeader
        : `sha256=${signatureHeader}`;

      if (!this.safeCompare(`sha256=${expectedSignature}`, signatureValue)) {
        await this.deliveriesService.create({
          ...baseDelivery,
          status: 'rejected',
          statusCode: 401,
          rejectReason: 'Invalid HMAC signature',
        });
        return {
          statusCode: 401,
          body: { error: 'Invalid signature. HMAC verification failed.' },
        };
      }
    }

    if (!rule.enabled || rule.mode === 'disabled') {
      await this.deliveriesService.create({
        ...baseDelivery,
        status: 'disabled',
        statusCode: 200,
        rejectReason: 'Rule is currently disabled',
      });
      return {
        statusCode: 200,
        body: {
          ok: true,
          processed: false,
          reason: 'Rule is currently disabled',
        },
      };
    }

    const rateCheck = await this.rateLimiter.checkLimit(ruleId);
    if (!rateCheck.allowed) {
      await this.deliveriesService.create({
        ...baseDelivery,
        status: 'rate_limited',
        statusCode: 429,
        rejectReason: `Rate limit exceeded (${rateCheck.remaining} remaining)`,
      });
      return {
        statusCode: 429,
        body: {
          error: 'Rate limit exceeded',
          retryAfter: rateCheck.retryAfterSeconds,
        },
      };
    }

    const idempotencyKey = `${ruleId}:${requestId}`;
    const existing = await this.executionsService.findByIdempotencyKey(idempotencyKey);
    if (existing) {
      await this.deliveriesService.create({
        ...baseDelivery,
        status: 'duplicate',
        statusCode: 200,
        rejectReason: 'Duplicate delivery',
      });
      return {
        statusCode: 200,
        body: { ok: true, processed: false, reason: 'Duplicate delivery' },
      };
    }

    if (!this.rulesQueue) {
      await this.deliveriesService.create({
        ...baseDelivery,
        status: 'rejected',
        statusCode: 503,
        rejectReason: 'Queue not available',
      });
      return {
        statusCode: 503,
        body: { error: 'Service temporarily unavailable' },
      };
    }

    const result = await processWebhook(
      this.rulesQueue,
      this.executionsService,
      {
        ruleId,
        deliveryId: requestId,
        event: 'generic',
        payload: body ?? {},
      },
    );

    const delivery = await this.deliveriesService.create({
      ...baseDelivery,
      status: 'accepted',
      statusCode: 200,
      rejectReason: null,
    });

    return {
      statusCode: 200,
      body: { ok: true, processed: result.processed, deliveryId: delivery.id },
    };
  }

  private safeCompare(a: string, b: string): boolean {
    const hashA = createHmac('sha256', 'compare').update(a).digest();
    const hashB = createHmac('sha256', 'compare').update(b).digest();
    return timingSafeEqual(hashA, hashB);
  }
}
