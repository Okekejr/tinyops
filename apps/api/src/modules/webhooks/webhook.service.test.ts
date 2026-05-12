import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// --- Mocks ---

const mockProcessWebhook = vi.fn().mockResolvedValue({ processed: true });
vi.mock('../../workers/webhook-processor.worker', () => ({
  processWebhook: (...args: unknown[]) => mockProcessWebhook(...args),
}));

const mockCreateHmac = vi.fn();
const mockTimingSafeEqual = vi.fn();
const mockRandomUUID = vi.fn();

vi.mock('crypto', () => ({
  createHmac: (...args: unknown[]) => mockCreateHmac(...args),
  timingSafeEqual: (...args: unknown[]) => mockTimingSafeEqual(...args),
  randomUUID: (...args: unknown[]) => mockRandomUUID(...args),
}));

// --- Service mocks ---

const rulesService = {
  findById: vi.fn(),
};

const deliveriesService = {
  create: vi.fn().mockResolvedValue({ id: 'delivery-001' }),
};

const rateLimiter = {
  checkLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 119, retryAfterSeconds: 0, mode: 'redis' }),
};

const executionsService = {
  findByIdempotencyKey: vi.fn().mockResolvedValue(null),
};

// --- Import after mocks ---

import { WebhookService } from './webhook.service';
import { WEBHOOK_DELIVERY_STATUS } from '@tinyops/shared';

// --- Helpers ---

function createService(): WebhookService {
  return new WebhookService(
    rulesService as any,
    deliveriesService as any,
    rateLimiter as any,
    executionsService as any,
  );
}

function validRule(overrides: Record<string, unknown> = {}) {
  return {
    id: 'rule-1',
    orgId: 'org-1',
    webhookSecret: 'secret-abc',
    previousWebhookSecret: null,
    previousSecretExpiresAt: null,
    hmacSecret: null,
    enabled: true,
    mode: 'active',
    ...overrides,
  };
}

function baseParams(overrides: Record<string, unknown> = {}) {
  return {
    ruleId: 'rule-1',
    secret: 'secret-abc',
    headers: { 'content-type': 'application/json' } as Record<string, string>,
    body: { event: 'push' },
    bodySize: 128,
    rawBody: undefined as Buffer | undefined,
    sourceIp: '10.0.0.1',
    ...overrides,
  };
}

// Setup crypto mocks to make safeCompare work correctly
function setupCryptoForSafeCompare() {
  // createHmac is used for both safeCompare and HMAC verification
  // For safeCompare: createHmac('sha256', 'compare').update(str).digest()
  // We simulate by returning a deterministic buffer based on input
  const digestBuffers = new Map<string, Buffer>();
  let currentKey = '';
  let currentInput = '';

  mockCreateHmac.mockImplementation((algo: string, key: string) => {
    currentKey = key;
    return {
      update: (input: string | Buffer) => {
        currentInput = typeof input === 'string' ? input : input.toString();
        return {
          digest: (encoding?: string) => {
            if (encoding === 'hex') {
              // HMAC verification path — return hex string
              const mapKey = `${algo}:${key}:${currentInput}`;
              return mapKey; // deterministic hex
            }
            // safeCompare path — return buffer
            const mapKey = `${algo}:${currentKey}:${currentInput}`;
            if (!digestBuffers.has(mapKey)) {
              digestBuffers.set(mapKey, Buffer.from(mapKey));
            }
            return digestBuffers.get(mapKey)!;
          },
        };
      },
    };
  });

  // timingSafeEqual compares two buffers
  mockTimingSafeEqual.mockImplementation((a: Buffer, b: Buffer) => {
    return a.toString() === b.toString();
  });
}

describe('WebhookService', () => {
  let service: WebhookService;

  beforeEach(() => {
    service = createService();
    setupCryptoForSafeCompare();
    mockRandomUUID.mockReturnValue('generated-uuid-1234');
    rulesService.findById.mockResolvedValue(validRule());
    deliveriesService.create.mockResolvedValue({ id: 'delivery-001' });
    rateLimiter.checkLimit.mockResolvedValue({ allowed: true, remaining: 119, retryAfterSeconds: 0 });
    executionsService.findByIdempotencyKey.mockResolvedValue(null);
    mockProcessWebhook.mockResolvedValue({ processed: true });

    // Set a queue so processWebhook can be called
    service.setQueue({ add: vi.fn() } as any);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ========================================
  // Content Validation
  // ========================================
  describe('receiveWebhook — content validation', () => {
    it('rejects text/xml content type with 415 unsupported_content_type', async () => {
      const result = await service.receiveWebhook(
        baseParams({ headers: { 'content-type': 'text/xml' } }),
      );
      expect(result.statusCode).toBe(415);
      expect(result.body.error).toContain('Unsupported content type');
      expect(deliveriesService.create).toHaveBeenCalledWith(
        expect.objectContaining({ status: WEBHOOK_DELIVERY_STATUS.REJECTED, statusCode: 415 }),
      );
    });

    it('accepts application/json content type and proceeds', async () => {
      const result = await service.receiveWebhook(
        baseParams({ headers: { 'content-type': 'application/json' } }),
      );
      expect(result.statusCode).not.toBe(415);
    });

    it('accepts application/x-www-form-urlencoded content type and proceeds', async () => {
      const result = await service.receiveWebhook(
        baseParams({ headers: { 'content-type': 'application/x-www-form-urlencoded' } }),
      );
      expect(result.statusCode).not.toBe(415);
    });

    it('rejects payload exceeding 256KB with 413 payload_too_large', async () => {
      const result = await service.receiveWebhook(
        baseParams({ bodySize: 256 * 1024 + 1 }),
      );
      expect(result.statusCode).toBe(413);
      expect(result.body.error).toBe('Payload too large');
      expect(result.body.maxBytes).toBe(256 * 1024);
      expect(deliveriesService.create).toHaveBeenCalledWith(
        expect.objectContaining({ status: WEBHOOK_DELIVERY_STATUS.REJECTED, statusCode: 413 }),
      );
    });
  });

  // ========================================
  // Rule Lookup
  // ========================================
  describe('receiveWebhook — rule lookup', () => {
    it('returns 401 when rule is not found', async () => {
      rulesService.findById.mockResolvedValue(null);
      const result = await service.receiveWebhook(baseParams());
      expect(result.statusCode).toBe(401);
      expect(result.body.error).toContain('Unauthorized');
      expect(deliveriesService.create).toHaveBeenCalledWith(
        expect.objectContaining({ status: WEBHOOK_DELIVERY_STATUS.REJECTED, statusCode: 401, rejectReason: 'Rule not found' }),
      );
    });

    it('returns 401 when rule exists but has no webhookSecret configured', async () => {
      rulesService.findById.mockResolvedValue(validRule({ webhookSecret: null }));
      const result = await service.receiveWebhook(baseParams());
      expect(result.statusCode).toBe(401);
      expect(result.body.error).toContain('Unauthorized');
    });

    it('generates request ID via randomUUID when x-request-id header is missing', async () => {
      await service.receiveWebhook(baseParams());
      expect(mockRandomUUID).toHaveBeenCalled();
      expect(deliveriesService.create).toHaveBeenCalledWith(
        expect.objectContaining({ requestId: 'generated-uuid-1234' }),
      );
    });
  });

  // ========================================
  // Layer 1: Webhook Secret Authentication
  // ========================================
  describe('receiveWebhook — Layer 1: webhook secret authentication', () => {
    it('accepts request when secret parameter matches rule.webhookSecret via safeCompare', async () => {
      const result = await service.receiveWebhook(baseParams({ secret: 'secret-abc' }));
      expect(result.statusCode).toBe(200);
      expect(result.body.ok).toBe(true);
    });

    it('returns 401 when secret parameter does not match rule.webhookSecret', async () => {
      const result = await service.receiveWebhook(baseParams({ secret: 'wrong-secret' }));
      expect(result.statusCode).toBe(401);
      expect(result.body.error).toContain('Unauthorized');
      expect(deliveriesService.create).toHaveBeenCalledWith(
        expect.objectContaining({ status: WEBHOOK_DELIVERY_STATUS.REJECTED, rejectReason: 'Invalid webhook secret' }),
      );
    });

    it('accepts previous webhook secret when previousSecretExpiresAt has not passed', async () => {
      const futureDate = new Date(Date.now() + 60_000).toISOString();
      rulesService.findById.mockResolvedValue(
        validRule({
          webhookSecret: 'new-secret',
          previousWebhookSecret: 'old-secret',
          previousSecretExpiresAt: futureDate,
        }),
      );
      const result = await service.receiveWebhook(baseParams({ secret: 'old-secret' }));
      expect(result.statusCode).toBe(200);
      expect(result.body.ok).toBe(true);
    });

    it('rejects previous webhook secret when previousSecretExpiresAt has passed', async () => {
      const pastDate = new Date(Date.now() - 60_000).toISOString();
      rulesService.findById.mockResolvedValue(
        validRule({
          webhookSecret: 'new-secret',
          previousWebhookSecret: 'old-secret',
          previousSecretExpiresAt: pastDate,
        }),
      );
      const result = await service.receiveWebhook(baseParams({ secret: 'old-secret' }));
      expect(result.statusCode).toBe(401);
    });
  });

  // ========================================
  // Layer 2: Optional HMAC Signature Verification
  // ========================================
  describe('receiveWebhook — Layer 2: optional HMAC signature verification', () => {
    const hmacSecret = 'hmac-key-123';

    function setupHmacRule() {
      rulesService.findById.mockResolvedValue(validRule({ hmacSecret }));
    }

    function getExpectedSignature(body: unknown) {
      // Our mock createHmac returns `sha256:${key}:${input}` as hex
      const input = JSON.stringify(body ?? {});
      return `sha256:${hmacSecret}:${input}`;
    }

    it('validates HMAC signature via x-hub-signature-256 header when rule.hmacSecret is set', async () => {
      setupHmacRule();
      const body = { event: 'push' };
      const sig = getExpectedSignature(body);
      const result = await service.receiveWebhook(
        baseParams({
          body,
          headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${sig}` },
        }),
      );
      expect(result.statusCode).toBe(200);
      expect(result.body.ok).toBe(true);
    });

    it('validates HMAC signature via x-signature-256 header when rule.hmacSecret is set', async () => {
      setupHmacRule();
      const body = { event: 'push' };
      const sig = getExpectedSignature(body);
      const result = await service.receiveWebhook(
        baseParams({
          body,
          headers: { 'content-type': 'application/json', 'x-signature-256': `sha256=${sig}` },
        }),
      );
      expect(result.statusCode).toBe(200);
      expect(result.body.ok).toBe(true);
    });

    it('validates HMAC signature via stripe-signature header when rule.hmacSecret is set', async () => {
      setupHmacRule();
      const body = { event: 'push' };
      const sig = getExpectedSignature(body);
      const result = await service.receiveWebhook(
        baseParams({
          body,
          headers: { 'content-type': 'application/json', 'stripe-signature': `sha256=${sig}` },
        }),
      );
      expect(result.statusCode).toBe(200);
      expect(result.body.ok).toBe(true);
    });

    it('skips HMAC verification entirely when rule.hmacSecret is null', async () => {
      rulesService.findById.mockResolvedValue(validRule({ hmacSecret: null }));
      // No signature header at all — should proceed without HMAC check
      const result = await service.receiveWebhook(baseParams());
      expect(result.statusCode).toBe(200);
      expect(result.body.ok).toBe(true);
    });

    it('returns 401 with missing_signature when rule.hmacSecret is set but no signature header present', async () => {
      setupHmacRule();
      // Only content-type header, no signature headers
      const result = await service.receiveWebhook(
        baseParams({ headers: { 'content-type': 'application/json' } }),
      );
      expect(result.statusCode).toBe(401);
      expect(result.body.error).toContain('Missing signature');
      expect(deliveriesService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          status: WEBHOOK_DELIVERY_STATUS.REJECTED,
          rejectReason: 'Missing signature header (HMAC enabled)',
        }),
      );
    });
  });

  // ========================================
  // Rule State Checks (after auth)
  // ========================================
  describe('receiveWebhook — rule state checks (after auth)', () => {
    it('returns 200 with processed=false when rule.mode is disabled', async () => {
      rulesService.findById.mockResolvedValue(validRule({ mode: 'disabled' }));
      const result = await service.receiveWebhook(baseParams());
      expect(result.statusCode).toBe(200);
      expect(result.body.processed).toBe(false);
      expect(result.body.reason).toBe('Rule is currently disabled');
      expect(deliveriesService.create).toHaveBeenCalledWith(
        expect.objectContaining({ status: WEBHOOK_DELIVERY_STATUS.DISABLED }),
      );
    });

    it('returns 200 with processed=false when rule.enabled is false', async () => {
      rulesService.findById.mockResolvedValue(validRule({ enabled: false }));
      const result = await service.receiveWebhook(baseParams());
      expect(result.statusCode).toBe(200);
      expect(result.body.processed).toBe(false);
      expect(result.body.reason).toBe('Rule is currently disabled');
    });
  });

  // ========================================
  // Rate Limiting
  // ========================================
  describe('receiveWebhook — rate limiting', () => {
    it('returns 429 with retryAfterSeconds when rate limit exceeded (redis mode)', async () => {
      rateLimiter.checkLimit.mockResolvedValue({ allowed: false, remaining: 0, retryAfterSeconds: 30, mode: 'redis' });
      const result = await service.receiveWebhook(baseParams());
      expect(result.statusCode).toBe(429);
      expect(result.body.error).toBe('Rate limit exceeded');
      expect(result.body.retryAfter).toBe(30);
      expect(result.body.degraded).toBe(false);
      expect(result.headers['Retry-After']).toBe('30');
      expect(result.headers['X-RateLimit-Limit']).toBe('60');
      expect(result.headers['X-RateLimit-Remaining']).toBe('0');
      expect(result.headers['X-RateLimit-Reset']).toBeDefined();
      expect(rateLimiter.checkLimit).toHaveBeenCalledWith('rule-1', 60, 'org-1');
    });

    it('returns 429 with degraded=true and throttled_degraded status in fallback mode', async () => {
      rateLimiter.checkLimit.mockResolvedValue({ allowed: false, remaining: 0, retryAfterSeconds: 45, mode: 'memory-fallback' });
      const result = await service.receiveWebhook(baseParams());
      expect(result.statusCode).toBe(429);
      expect(result.body.error).toContain('safe to retry');
      expect(result.body.degraded).toBe(true);
      expect(deliveriesService.create).toHaveBeenCalledWith(
        expect.objectContaining({ status: WEBHOOK_DELIVERY_STATUS.THROTTLED_DEGRADED, statusCode: 429 }),
      );
    });

    it('proceeds to dedup check when under rate limit', async () => {
      rateLimiter.checkLimit.mockResolvedValue({ allowed: true, remaining: 119, retryAfterSeconds: 0, mode: 'redis' });
      const result = await service.receiveWebhook(baseParams());
      expect(result.statusCode).toBe(200);
      expect(executionsService.findByIdempotencyKey).toHaveBeenCalled();
    });

    it('includes rate limit headers on successful 200 response', async () => {
      const result = await service.receiveWebhook(baseParams());
      expect(result.statusCode).toBe(200);
      expect(result.headers['X-RateLimit-Limit']).toBe('60');
      expect(result.headers['X-RateLimit-Remaining']).toBeDefined();
      expect(result.headers['X-RateLimit-Reset']).toBeDefined();
    });

    it('does not include X-RateLimit-Mode on public responses', async () => {
      const result = await service.receiveWebhook(baseParams());
      expect(result.headers['X-RateLimit-Mode']).toBeUndefined();
    });
  });

  // ========================================
  // Deduplication
  // ========================================
  describe('receiveWebhook — deduplication', () => {
    it('returns 200 with processed=false and reason=duplicate for duplicate request', async () => {
      executionsService.findByIdempotencyKey.mockResolvedValue({ id: 'existing-exec' });
      const result = await service.receiveWebhook(baseParams());
      expect(result.statusCode).toBe(200);
      expect(result.body.processed).toBe(false);
      expect(result.body.reason).toBe('Duplicate delivery');
      expect(deliveriesService.create).toHaveBeenCalledWith(
        expect.objectContaining({ status: WEBHOOK_DELIVERY_STATUS.DUPLICATE }),
      );
    });

    it('proceeds to processing when idempotency key is new', async () => {
      executionsService.findByIdempotencyKey.mockResolvedValue(null);
      const result = await service.receiveWebhook(baseParams());
      expect(result.statusCode).toBe(200);
      expect(mockProcessWebhook).toHaveBeenCalled();
    });
  });

  // ========================================
  // Webhook Processing
  // ========================================
  describe('receiveWebhook — webhook processing', () => {
    it('calls processWebhook with rule queue and execution params when all checks pass', async () => {
      const mockQueue = { add: vi.fn() } as any;
      service.setQueue(mockQueue);

      const result = await service.receiveWebhook(baseParams());
      expect(result.statusCode).toBe(200);
      expect(result.body.ok).toBe(true);
      expect(result.body.processed).toBe(true);
      expect(mockProcessWebhook).toHaveBeenCalledWith(
        mockQueue,
        executionsService,
        expect.objectContaining({
          ruleId: 'rule-1',
          deliveryId: 'generated-uuid-1234',
          event: 'generic',
          payload: { event: 'push' },
        }),
      );
    });

    it('returns 503 with Retry-After header when rulesQueue is null', async () => {
      const freshService = createService();
      const result = await freshService.receiveWebhook(baseParams());
      expect(result.statusCode).toBe(503);
      expect(result.body.error).toBe('Service temporarily unavailable');
      expect(result.body.retryAfter).toBe(30);
      expect(result.headers['Retry-After']).toBe('30');
      expect(deliveriesService.create).toHaveBeenCalledWith(
        expect.objectContaining({ status: WEBHOOK_DELIVERY_STATUS.REJECTED, statusCode: 503, rejectReason: 'Queue not available' }),
      );
    });
  });

  // ========================================
  // Delivery Recording
  // ========================================
  describe('receiveWebhook — delivery recording', () => {
    it('records delivery via deliveriesService.create for every webhook regardless of outcome', async () => {
      await service.receiveWebhook(baseParams());
      expect(deliveriesService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          requestHeaders: { 'content-type': 'application/json' },
          requestBody: { event: 'push' },
          requestBodySize: 128,
          sourceIp: '10.0.0.1',
        }),
      );
    });

    it('records delivery even when webhook is rejected', async () => {
      rulesService.findById.mockResolvedValue(null);
      await service.receiveWebhook(baseParams());
      expect(deliveriesService.create).toHaveBeenCalledWith(
        expect.objectContaining({ status: WEBHOOK_DELIVERY_STATUS.REJECTED, statusCode: 401 }),
      );
    });

    it('propagates unhandled error when deliveriesService.create throws — documents no fault-tolerance for delivery recording', async () => {
      deliveriesService.create.mockRejectedValue(new Error('DB connection failed'));
      // The first call to deliveriesService.create will be for the rejected delivery (415)
      await expect(
        service.receiveWebhook(baseParams({ headers: { 'content-type': 'text/xml' } })),
      ).rejects.toThrow('DB connection failed');
    });
  });

  // ========================================
  // setQueue
  // ========================================
  describe('setQueue', () => {
    it('sets the BullMQ queue reference for subsequent processWebhook calls', async () => {
      const freshService = createService();
      // Before setting queue, should return 503
      const result1 = await freshService.receiveWebhook(baseParams());
      expect(result1.statusCode).toBe(503);

      // After setting queue, should succeed
      const mockQueue = { add: vi.fn() } as any;
      freshService.setQueue(mockQueue);
      const result2 = await freshService.receiveWebhook(baseParams());
      expect(result2.statusCode).toBe(200);
      expect(mockProcessWebhook).toHaveBeenCalledWith(
        mockQueue,
        expect.anything(),
        expect.anything(),
      );
    });
  });
});
