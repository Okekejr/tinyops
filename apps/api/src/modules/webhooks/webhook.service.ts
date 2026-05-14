import { Injectable, Inject, forwardRef } from '@nestjs/common';
import { randomUUID, timingSafeEqual, createHmac } from 'crypto';
import { RULE_MODES, WEBHOOK_DELIVERY_STATUS } from '@tinyops/shared';
import { Queue } from 'bullmq';
import { RulesService } from '../rules/rules.service';
import { WebhookDeliveriesService } from './webhook-deliveries.service';
import { WebhookRateLimiter } from './webhook-rate-limiter';
import { ExecutionsService } from '../executions/executions.service';
import { processWebhook } from '../../workers/webhook-processor.worker';
import { logger } from '../../common/logger';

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
  headers: Record<string, string>;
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
        status: WEBHOOK_DELIVERY_STATUS.REJECTED,
        statusCode: 415,
        rejectReason: 'Unsupported content type',
      });
      return {
        statusCode: 415,
        headers: {},
        body: {
          error:
            'Unsupported content type. Send application/json or application/x-www-form-urlencoded',
        },
      };
    }

    if (bodySize > MAX_PAYLOAD_BYTES) {
      await this.deliveriesService.create({
        ...baseDelivery,
        status: WEBHOOK_DELIVERY_STATUS.REJECTED,
        statusCode: 413,
        rejectReason: `Payload too large: ${bodySize} bytes`,
      });
      return {
        statusCode: 413,
        headers: {},
        body: { error: 'Payload too large', maxBytes: MAX_PAYLOAD_BYTES },
      };
    }

    const rule = await this.rulesService.findById(ruleId);
    if (!rule || !rule.webhookSecret) {
      await this.deliveriesService.create({
        ...baseDelivery,
        status: WEBHOOK_DELIVERY_STATUS.REJECTED,
        statusCode: 401,
        rejectReason: 'Rule not found',
      });
      return {
        statusCode: 401,
        headers: {},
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
        status: WEBHOOK_DELIVERY_STATUS.REJECTED,
        statusCode: 401,
        rejectReason: 'Invalid webhook secret',
      });
      return {
        statusCode: 401,
        headers: {},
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
          status: WEBHOOK_DELIVERY_STATUS.REJECTED,
          statusCode: 401,
          rejectReason: 'Missing signature header (HMAC enabled)',
        });
        return {
          statusCode: 401,
          headers: {},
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
          status: WEBHOOK_DELIVERY_STATUS.REJECTED,
          statusCode: 401,
          rejectReason: 'Invalid HMAC signature',
        });
        return {
          statusCode: 401,
          headers: {},
          body: { error: 'Invalid signature. HMAC verification failed.' },
        };
      }
    }

    if (!rule.enabled || rule.mode === RULE_MODES.DISABLED) {
      await this.deliveriesService.create({
        ...baseDelivery,
        status: WEBHOOK_DELIVERY_STATUS.DISABLED,
        statusCode: 200,
        rejectReason: 'Rule is currently disabled',
      });
      return {
        statusCode: 200,
        headers: {},
        body: {
          ok: true,
          processed: false,
          reason: 'Rule is currently disabled',
        },
      };
    }

    const rawLimit = rule.webhookRateLimit;
    let maxPerMinute: number;
    if (rawLimit === -1) {
      maxPerMinute = -1;
    } else if (typeof rawLimit === 'number' && rawLimit > 0) {
      maxPerMinute = rawLimit;
    } else {
      maxPerMinute = 60;
      if (rawLimit !== null && rawLimit !== undefined) {
        logger.warn(
          { ruleId, rawLimit, rawLimitType: typeof rawLimit },
          'webhookRateLimit invalid value — falling back to default 60/min',
        );
      }
    }
    const rateCheck = await this.rateLimiter.checkLimit(ruleId, maxPerMinute, rule.orgId);
    if (!rateCheck.allowed) {
      const status = rateCheck.mode === 'memory-fallback' ? WEBHOOK_DELIVERY_STATUS.THROTTLED_DEGRADED : WEBHOOK_DELIVERY_STATUS.RATE_LIMITED;
      await this.deliveriesService.create({
        ...baseDelivery,
        status,
        statusCode: 429,
        rejectReason: rateCheck.mode === 'memory-fallback'
          ? 'Rate limit enforced via fallback (Redis unavailable)'
          : `Rate limit exceeded (${rateCheck.remaining} remaining)`,
      });
      return {
        statusCode: 429,
        headers: {
          'Retry-After': String(rateCheck.retryAfterSeconds),
          'X-RateLimit-Limit': maxPerMinute === -1 ? 'unlimited' : String(maxPerMinute),
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': String(Math.ceil(Date.now() / 1000) + rateCheck.retryAfterSeconds),
        },
        body: {
          error: rateCheck.mode === 'memory-fallback'
            ? 'Rate limit temporarily enforced with reduced precision. Your request is safe to retry.'
            : 'Rate limit exceeded',
          retryAfter: rateCheck.retryAfterSeconds,
          degraded: rateCheck.mode === 'memory-fallback',
        },
      };
    }

    const idempotencyKey = `${ruleId}:${requestId}`;
    const existing = await this.executionsService.findByIdempotencyKey(idempotencyKey);
    if (existing) {
      await this.deliveriesService.create({
        ...baseDelivery,
        status: WEBHOOK_DELIVERY_STATUS.DUPLICATE,
        statusCode: 200,
        rejectReason: 'Duplicate delivery',
      });
      return {
        statusCode: 200,
        headers: {},
        body: {
          ok: true,
          processed: false,
          reason: 'Duplicate delivery',
          dedup_window_hours: 24,
          hint: 'This request ID was seen within the last 24 hours. Retries after 24h are accepted as new deliveries.',
        },
      };
    }

    if (!this.rulesQueue) {
      await this.deliveriesService.create({
        ...baseDelivery,
        status: WEBHOOK_DELIVERY_STATUS.REJECTED,
        statusCode: 503,
        rejectReason: 'Queue not available',
      });
      return {
        statusCode: 503,
        headers: {
          'Retry-After': '30',
        },
        body: { error: 'Service temporarily unavailable', retryAfter: 30 },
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

    let deliveryId: string | undefined;
    try {
      const delivery = await this.deliveriesService.create({
        ...baseDelivery,
        status: WEBHOOK_DELIVERY_STATUS.ACCEPTED,
        statusCode: 200,
        rejectReason: null,
      });
      deliveryId = delivery.id;
    } catch (error) {
      logger.error({ error: String(error), ruleId }, 'Failed to record webhook delivery — processing succeeded');
    }

    return {
      statusCode: 200,
      headers: {
        'X-RateLimit-Limit': maxPerMinute === -1 ? 'unlimited' : String(maxPerMinute),
        'X-RateLimit-Remaining': String(rateCheck.remaining),
        'X-RateLimit-Reset': String(Math.ceil(Date.now() / 1000) + 60),
      },
      body: { ok: true, processed: result.processed, deliveryId: deliveryId ?? requestId },
    };
  }

  private safeCompare(a: string, b: string): boolean {
    const hashA = createHmac('sha256', 'compare').update(a).digest();
    const hashB = createHmac('sha256', 'compare').update(b).digest();
    return timingSafeEqual(hashA, hashB);
  }
}
