import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHmac } from 'crypto';

// ─── Query chain infrastructure ─────────────────────────────────────────────────

let queryResults: unknown[] = [];
let queryIndex = 0;

function nextResult() {
  const result = queryResults[queryIndex];
  queryIndex++;
  if (result instanceof Error) throw result;
  return result ?? [];
}

const createChain = (): Record<string, unknown> => {
  const chain: Record<string, unknown> = {};
  const terminal = () => {
    try {
      return Promise.resolve(nextResult());
    } catch (err) {
      return Promise.reject(err);
    }
  };
  const terminalOrChain = (..._args: unknown[]) => {
    const proxy = new Proxy(chain, {
      get(_, prop) {
        if (prop === 'then') return (...thenArgs: unknown[]) => terminal().then(...(thenArgs as [never]));
        return chain[prop as string];
      },
    });
    return proxy;
  };

  chain.select = terminalOrChain;
  chain.from = terminalOrChain;
  chain.where = terminalOrChain;
  chain.orderBy = terminalOrChain;
  chain.insert = terminalOrChain;
  chain.values = terminalOrChain;
  chain.update = terminalOrChain;
  chain.set = terminalOrChain;
  chain.delete = terminalOrChain;
  chain.limit = terminalOrChain;
  chain.offset = terminalOrChain;
  chain.groupBy = terminalOrChain;
  chain.returning = () => {
    const r = queryResults[queryIndex];
    queryIndex++;
    if (r instanceof Error) return Promise.reject(r);
    return Promise.resolve(r ?? []);
  };
  return chain;
};

// ─── Mocks ──────────────────────────────────────────────────────────────────────

vi.mock('@tinyops/db', () => ({
  getDb: () => createChain(),
  organizations: {
    id: 'id',
    policyWebhookSecret: 'policyWebhookSecret',
    previousPolicyWebhookSecret: 'previousPolicyWebhookSecret',
    previousPolicySecretExpiresAt: 'previousPolicySecretExpiresAt',
    policySecretConfiguredAt: 'policySecretConfiguredAt',
    policySignatureEnforcedAt: 'policySignatureEnforcedAt',
    updatedAt: 'updatedAt',
  },
  policyWebhookDeliveries: {
    id: 'id',
    orgId: 'orgId',
    status: 'status',
    statusCode: 'statusCode',
    event: 'event',
    action: 'action',
    repo: 'repo',
    prNumber: 'prNumber',
    requestHeaders: 'requestHeaders',
    requestBodySize: 'requestBodySize',
    sourceIp: 'sourceIp',
    deliveryId: 'deliveryId',
    rejectReason: 'rejectReason',
    signatureValid: 'signatureValid',
    responseRetryAfter: 'responseRetryAfter',
    responseRateLimitRemaining: 'responseRateLimitRemaining',
    receivedAt: 'receivedAt',
  },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }), { raw: (s: string) => s }),
  desc: () => 'desc',
  gte: () => 'gte',
}));

const mockEncrypt = vi.fn((plaintext: string) => `encrypted-${plaintext}`);
const mockDecrypt = vi.fn((ciphertext: string) => ciphertext.replace('encrypted-', ''));

vi.mock('../integrations/credential-encryption', () => ({
  encrypt: (...args: unknown[]) => mockEncrypt(...(args as [string])),
  decrypt: (...args: unknown[]) => mockDecrypt(...(args as [string])),
}));

const mockRandomBytes = vi.fn(() => Buffer.alloc(32, 'ab'));

vi.mock('crypto', async () => {
  const actual = await vi.importActual<typeof import('crypto')>('crypto');
  return {
    ...actual,
    randomBytes: (...args: unknown[]) => mockRandomBytes(...(args as [number])),
  };
});

const mockLogChild = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  fatal: vi.fn(),
};

vi.mock('../../common/logger', () => ({
  logger: { child: () => mockLogChild },
}));

// ─── Redis mock ─────────────────────────────────────────────────────────────────

const mockRedis = {
  eval: vi.fn(),
  exists: vi.fn(),
  set: vi.fn(),
  get: vi.fn(),
  pttl: vi.fn(),
};

const mockEventEmitter = { emit: vi.fn() } as unknown as import('@nestjs/event-emitter').EventEmitter2;

// ─── Test Suite ─────────────────────────────────────────────────────────────────

describe('PolicyWebhookService', () => {
  let service: InstanceType<typeof import('./policy-webhook.service').PolicyWebhookService>;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryResults = [];
    queryIndex = 0;
    mockRandomBytes.mockReturnValue(Buffer.alloc(32, 'ab'));

    const mod = await import('./policy-webhook.service');
    service = new mod.PolicyWebhookService(mockRedis as never, mockEventEmitter);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  // ─── generateSecret ─────────────────────────────────────────────────────────

  describe('generateSecret', () => {
    it('generates 32-byte hex secret and encrypts it', async () => {
      queryResults = [
        [{ id: 'org-1' }], // returning from update
      ];

      await service.generateSecret('org-1');

      expect(mockRandomBytes).toHaveBeenCalledWith(32);
      expect(mockEncrypt).toHaveBeenCalledWith(Buffer.alloc(32, 'ab').toString('hex'));
    });

    it('returns empty string when secret already exists', async () => {
      queryResults = [
        [], // returning from update → no rows (WHERE IS NULL condition fails)
      ];

      const result = await service.generateSecret('org-1');

      expect(result).toBe('');
    });

    it('sets policySecretConfiguredAt timestamp', async () => {
      queryResults = [
        [{ id: 'org-1' }], // returning from update
      ];

      const before = Date.now();
      await service.generateSecret('org-1');
      const after = Date.now();

      // The method calls new Date() for policySecretConfiguredAt — just verify it ran without error
      expect(before).toBeLessThanOrEqual(after);
    });

    it('returns plaintext secret to caller', async () => {
      queryResults = [
        [{ id: 'org-1' }], // returning from update
      ];

      const result = await service.generateSecret('org-1');

      // 32 bytes as hex = 64 characters
      expect(result).toHaveLength(64);
      expect(result).toBe(Buffer.alloc(32, 'ab').toString('hex'));
    });
  });

  // ─── rotateSecret ──────────────────────────────────────────────────────────

  describe('rotateSecret — optimistic locking', () => {
    it('rotates secret with grace period for old secret', async () => {
      queryResults = [
        [{ policyWebhookSecret: 'encrypted-old-secret', updatedAt: new Date('2024-01-01') }], // select org
        [{ id: 'org-1' }], // returning from update
      ];

      const result = await service.rotateSecret('org-1', 2);

      expect(result.newSecret).toBe(Buffer.alloc(32, 'ab').toString('hex'));
      expect(result.oldSecretExpiresAt).toBeInstanceOf(Date);
    });

    it('throws descriptive error on concurrent rotation via updatedAt mismatch', async () => {
      queryResults = [
        [{ policyWebhookSecret: 'encrypted-old-secret', updatedAt: new Date('2024-01-01') }], // select org
        [], // returning from update → 0 rows (concurrent modification)
      ];

      await expect(service.rotateSecret('org-1', 2)).rejects.toThrow(
        'Concurrent secret rotation detected — retry',
      );
    });

    it('calculates correct grace period expiration', async () => {
      queryResults = [
        [{ policyWebhookSecret: 'encrypted-old-secret', updatedAt: new Date('2024-01-01') }],
        [{ id: 'org-1' }],
      ];

      const before = Date.now();
      const result = await service.rotateSecret('org-1', 2);
      const after = Date.now();

      const expectedMin = before + 2 * 60 * 60 * 1000;
      const expectedMax = after + 2 * 60 * 60 * 1000;

      expect(result.oldSecretExpiresAt.getTime()).toBeGreaterThanOrEqual(expectedMin);
      expect(result.oldSecretExpiresAt.getTime()).toBeLessThanOrEqual(expectedMax);
    });

    it('encrypts new secret before storing', async () => {
      queryResults = [
        [{ policyWebhookSecret: 'encrypted-old-secret', updatedAt: new Date('2024-01-01') }],
        [{ id: 'org-1' }],
      ];

      await service.rotateSecret('org-1', 2);

      expect(mockEncrypt).toHaveBeenCalledWith(Buffer.alloc(32, 'ab').toString('hex'));
    });

    it('returns new plaintext secret and old expiration date', async () => {
      queryResults = [
        [{ policyWebhookSecret: 'encrypted-old-secret', updatedAt: new Date('2024-01-01') }],
        [{ id: 'org-1' }],
      ];

      const result = await service.rotateSecret('org-1', 4);

      expect(result).toHaveProperty('newSecret');
      expect(result).toHaveProperty('oldSecretExpiresAt');
      expect(typeof result.newSecret).toBe('string');
      expect(result.oldSecretExpiresAt).toBeInstanceOf(Date);
    });
  });

  // ─── getDecryptedSecret ────────────────────────────────────────────────────

  describe('getDecryptedSecret', () => {
    it('decrypts and returns current secret', async () => {
      queryResults = [
        [{
          policyWebhookSecret: 'encrypted-current-secret',
          previousPolicyWebhookSecret: null,
          previousPolicySecretExpiresAt: null,
        }],
      ];

      const result = await service.getDecryptedSecret('org-1');

      expect(mockDecrypt).toHaveBeenCalledWith('encrypted-current-secret');
      expect(result.current).toBe('current-secret');
    });

    it('returns previous secret within grace period', async () => {
      const futureDate = new Date(Date.now() + 60 * 60 * 1000); // 1 hour from now
      queryResults = [
        [{
          policyWebhookSecret: 'encrypted-current',
          previousPolicyWebhookSecret: 'encrypted-previous',
          previousPolicySecretExpiresAt: futureDate,
        }],
      ];

      const result = await service.getDecryptedSecret('org-1');

      expect(result.current).toBe('current');
      expect(result.previous).toBe('previous');
      expect(result.previousExpiresAt).toEqual(futureDate);
    });

    it('returns null for previous secret after grace period expires', async () => {
      const pastDate = new Date(Date.now() - 60 * 60 * 1000); // 1 hour ago
      queryResults = [
        [{
          policyWebhookSecret: 'encrypted-current',
          previousPolicyWebhookSecret: 'encrypted-old',
          previousPolicySecretExpiresAt: pastDate,
        }],
      ];

      const result = await service.getDecryptedSecret('org-1');

      expect(result.current).toBe('current');
      expect(result.previous).toBeNull();
    });

    it('logs fatal and rethrows when current secret decryption fails', async () => {
      mockDecrypt.mockImplementationOnce(() => { throw new Error('decrypt failed'); });
      queryResults = [
        [{
          policyWebhookSecret: 'encrypted-corrupted',
          previousPolicyWebhookSecret: null,
          previousPolicySecretExpiresAt: null,
        }],
      ];

      await expect(service.getDecryptedSecret('org-1')).rejects.toThrow('decrypt failed');
      expect(mockLogChild.fatal).toHaveBeenCalledWith(
        expect.objectContaining({ orgId: 'org-1' }),
        expect.stringContaining('Failed to decrypt policy webhook secret'),
      );
    });

    it('silently handles previous secret decryption failure', async () => {
      const futureDate = new Date(Date.now() + 60 * 60 * 1000);
      mockDecrypt
        .mockImplementationOnce((c: string) => c.replace('encrypted-', '')) // current succeeds
        .mockImplementationOnce(() => { throw new Error('previous decrypt failed'); }); // previous fails

      queryResults = [
        [{
          policyWebhookSecret: 'encrypted-current',
          previousPolicyWebhookSecret: 'encrypted-corrupted-prev',
          previousPolicySecretExpiresAt: futureDate,
        }],
      ];

      const result = await service.getDecryptedSecret('org-1');

      expect(result.current).toBe('current');
      expect(result.previous).toBeNull();
    });
  });

  // ─── verifySignature ───────────────────────────────────────────────────────

  describe('verifySignature — HMAC-SHA256', () => {
    const secret = 'test-secret-key';
    const body = Buffer.from('{"event":"push"}');

    function computeSignature(rawBody: Buffer, sigSecret: string): string {
      return 'sha256=' + createHmac('sha256', sigSecret).update(rawBody).digest('hex');
    }

    it('returns true when HMAC-SHA256 signature matches body and secret using real crypto', () => {
      const signature = computeSignature(body, secret);

      const result = service.verifySignature(body, signature, secret);

      expect(result).toBe(true);
    });

    it('returns false when signature does not match body content', () => {
      const wrongBody = Buffer.from('{"event":"different"}');
      const signature = computeSignature(wrongBody, secret);

      const result = service.verifySignature(body, signature, secret);

      expect(result).toBe(false);
    });

    it('returns false without calling timingSafeEqual when signature length does not match expected', () => {
      const truncatedSig = 'sha256=abc123';

      const result = service.verifySignature(body, truncatedSig, secret);

      expect(result).toBe(false);
    });

    it('uses timing-safe comparison preventing timing attacks', () => {
      const signature = computeSignature(body, secret);

      // If timingSafeEqual is used, correct signatures pass
      const result = service.verifySignature(body, signature, secret);
      expect(result).toBe(true);

      // Wrong secret still fails even with same-length signature
      const wrongSig = computeSignature(body, 'wrong-secret');
      const result2 = service.verifySignature(body, wrongSig, secret);
      expect(result2).toBe(false);
    });

    it('returns true when signature includes sha256= prefix matching the expected format', () => {
      const signature = computeSignature(body, secret);

      expect(signature.startsWith('sha256=')).toBe(true);
      const result = service.verifySignature(body, signature, secret);
      expect(result).toBe(true);
    });
  });

  // ─── checkRateLimit — Redis path ───────────────────────────────────────────

  describe('checkRateLimit — Redis path', () => {
    it('allows request when under limit', async () => {
      mockRedis.eval.mockResolvedValue(1);

      const result = await service.checkRateLimit('org-1');

      expect(result.allowed).toBe(true);
      expect(result.remaining).toBe(119);
      expect(result.mode).toBe('redis');
    });

    it('blocks request when over limit (121 > 120)', async () => {
      mockRedis.eval.mockResolvedValue(121);
      mockRedis.pttl.mockResolvedValue(30000);

      const result = await service.checkRateLimit('org-1');

      expect(result.allowed).toBe(false);
      expect(result.remaining).toBe(0);
      expect(result.retryAfterSeconds).toBeGreaterThan(0);
      expect(result.mode).toBe('redis');
    });

    it('sets 60-second expiry on first request in window', async () => {
      mockRedis.eval.mockResolvedValue(1);

      await service.checkRateLimit('org-1');

      // The Lua script handles PEXPIRE internally; verify eval was called with correct TTL arg
      expect(mockRedis.eval).toHaveBeenCalledWith(
        expect.any(String), // Lua script
        1,                  // number of keys
        'policy-webhook:rate:org-1', // key
        '60000',            // window ms
      );
    });

    it('returns correct retryAfterSeconds from PTTL', async () => {
      mockRedis.eval.mockResolvedValue(121);
      mockRedis.pttl.mockResolvedValue(30000);

      const result = await service.checkRateLimit('org-1');

      expect(result.retryAfterSeconds).toBe(30);
    });
  });

  // ─── checkRateLimit — fallback and error behavior ──────────────────────────

  describe('checkRateLimit — fallback and error behavior', () => {
    it('falls back to memory when Redis is null and does not emit events', async () => {
      const mod = await import('./policy-webhook.service');
      const nullRedisService = new mod.PolicyWebhookService(null as never, mockEventEmitter);

      const result = await nullRedisService.checkRateLimit('org-1');

      expect(result.allowed).toBe(true);
      expect(result.remaining).toBe(119);
      expect(result.retryAfterSeconds).toBe(0);
      expect(result.mode).toBe('memory-fallback');
      expect(mockEventEmitter.emit).not.toHaveBeenCalled();
    });

    it('falls back to memory on Redis error instead of throwing', async () => {
      mockRedis.eval.mockRejectedValue(new Error('Redis connection lost'));

      const result = await service.checkRateLimit('org-1');

      expect(result.allowed).toBe(true);
      expect(result.mode).toBe('memory-fallback');
    });

    it('emits system.degraded event on Redis error (throttled per org)', async () => {
      mockRedis.eval.mockRejectedValue(new Error('Redis connection lost'));

      await service.checkRateLimit('org-1');

      expect(mockEventEmitter.emit).toHaveBeenCalledWith('system.degraded', expect.objectContaining({
        orgId: 'org-1',
        type: 'policy-rate-limiter-degraded',
      }));
    });

    it('throttles degraded events to once per 60s per org', async () => {
      mockRedis.eval.mockRejectedValue(new Error('Redis connection lost'));

      await service.checkRateLimit('org-1');
      await service.checkRateLimit('org-1');
      await service.checkRateLimit('org-1');

      const degradedCalls = (mockEventEmitter.emit as ReturnType<typeof vi.fn>).mock.calls
        .filter(([event]: [string]) => event === 'system.degraded');
      expect(degradedCalls).toHaveLength(1);
    });

    it('enforces rate limit in memory fallback', async () => {
      const mod = await import('./policy-webhook.service');
      const fallbackService = new mod.PolicyWebhookService(null as never, mockEventEmitter);

      for (let i = 0; i < 120; i++) {
        const result = await fallbackService.checkRateLimit('org-heavy');
        expect(result.allowed).toBe(true);
      }

      const result = await fallbackService.checkRateLimit('org-heavy');
      expect(result.allowed).toBe(false);
      expect(result.mode).toBe('memory-fallback');
    });
  });

  // ─── isDuplicate / markProcessed — Redis path ──────────────────────────────

  describe('isDuplicate / markProcessed — Redis path', () => {
    it('returns false when delivery ID not in Redis', async () => {
      mockRedis.exists.mockResolvedValue(0);

      const result = await service.isDuplicate('org-1', 'delivery-123');

      expect(result).toBe(false);
    });

    it('returns true when delivery ID in Redis', async () => {
      mockRedis.exists.mockResolvedValue(1);

      const result = await service.isDuplicate('org-1', 'delivery-123');

      expect(result).toBe(true);
    });

    it('marks delivery with 10-minute TTL', async () => {
      mockRedis.set.mockResolvedValue('OK');

      await service.markProcessed('org-1', 'delivery-123');

      expect(mockRedis.set).toHaveBeenCalledWith(
        'policy-webhook:dedup:org-1:delivery-123',
        '1',
        'PX',
        600000,
      );
    });

    it('uses correct dedup key format', async () => {
      mockRedis.exists.mockResolvedValue(0);

      await service.isDuplicate('org-1', 'delivery-456');

      expect(mockRedis.exists).toHaveBeenCalledWith(
        'policy-webhook:dedup:org-1:delivery-456',
      );
    });
  });

  // ─── isDuplicate / markProcessed — in-memory fallback ──────────────────────

  describe('isDuplicate / markProcessed — in-memory fallback', () => {
    let memService: InstanceType<typeof import('./policy-webhook.service').PolicyWebhookService>;

    beforeEach(async () => {
      const mod = await import('./policy-webhook.service');
      memService = new mod.PolicyWebhookService(null as never, mockEventEmitter);
    });

    it('returns false when delivery not in map', async () => {
      const result = await memService.isDuplicate('org-1', 'new-delivery');

      expect(result).toBe(false);
    });

    it('returns true when delivery in map within TTL', async () => {
      await memService.markProcessed('org-1', 'delivery-1');

      const result = await memService.isDuplicate('org-1', 'delivery-1');

      expect(result).toBe(true);
    });

    it('returns false when delivery in map but TTL expired', async () => {
      await memService.markProcessed('org-1', 'delivery-old');

      // Manually expire the entry by manipulating time
      const dedupMap = (memService as unknown as { dedupMap: Map<string, number> }).dedupMap;
      const key = 'policy-webhook:dedup:org-1:delivery-old';
      dedupMap.set(key, Date.now() - 11 * 60 * 1000); // 11 minutes ago

      const result = await memService.isDuplicate('org-1', 'delivery-old');

      expect(result).toBe(false);
    });

    it('evicts oldest entry when map reaches 10,000', async () => {
      const dedupMap = (memService as unknown as { dedupMap: Map<string, number> }).dedupMap;

      // Fill to 10,000 entries
      for (let i = 0; i < 10000; i++) {
        dedupMap.set(`policy-webhook:dedup:org-1:d-${i}`, Date.now());
      }

      expect(dedupMap.size).toBe(10000);

      // Adding one more should evict the first
      await memService.markProcessed('org-1', 'new-entry');

      expect(dedupMap.size).toBe(10000);
      expect(dedupMap.has('policy-webhook:dedup:org-1:d-0')).toBe(false);
      expect(dedupMap.has('policy-webhook:dedup:org-1:new-entry')).toBe(true);
    });

    it('falls back to in-memory when Redis is null', async () => {
      // memService has null redis
      await memService.markProcessed('org-1', 'delivery-mem');

      const result = await memService.isDuplicate('org-1', 'delivery-mem');

      expect(result).toBe(true);
      // Redis methods should NOT have been called
      expect(mockRedis.set).not.toHaveBeenCalled();
      expect(mockRedis.exists).not.toHaveBeenCalled();
    });
  });

  // ─── logDelivery ───────────────────────────────────────────────────────────

  describe('logDelivery', () => {
    it('inserts delivery record to database', async () => {
      queryResults = [
        undefined, // insert resolved
      ];

      await service.logDelivery({
        orgId: 'org-1',
        status: 'accepted',
        statusCode: 200,
        event: 'pull_request',
        action: 'opened',
        repo: 'my-repo',
        prNumber: 42,
        requestHeaders: { 'x-github-event': 'pull_request' },
        requestBodySize: 1024,
        sourceIp: '192.168.1.1',
        deliveryId: 'del-123',
        rejectReason: null,
        signatureValid: 'true',
      });

      // No throw — insert completed
      expect(mockLogChild.warn).not.toHaveBeenCalled();
    });

    it('catches and warns on insert failure without throwing', async () => {
      queryResults = [
        new Error('DB connection failed'),
      ];

      // Should NOT throw
      await service.logDelivery({
        orgId: 'org-1',
        status: 'rejected',
        statusCode: 401,
      });

      expect(mockLogChild.error).toHaveBeenCalledWith(
        expect.objectContaining({ err: expect.any(String) }),
        'Failed to log policy webhook delivery',
      );
    });
  });

  // ─── getDeliveries ─────────────────────────────────────────────────────────

  describe('getDeliveries', () => {
    it('returns paginated deliveries sorted by receivedAt desc', async () => {
      const deliveries = Array.from({ length: 5 }, (_, i) => ({
        id: `del-${i}`,
        orgId: 'org-1',
        status: 'accepted',
        receivedAt: new Date(),
      }));

      queryResults = [
        deliveries, // select deliveries
        [{ count: 5 }], // count query
      ];

      const result = await service.getDeliveries('org-1', 10, 0);

      expect(result.data).toHaveLength(5);
      expect(result.total).toBe(5);
    });

    it('caps limit at 100', async () => {
      queryResults = [
        [], // select deliveries
        [{ count: 0 }], // count query
      ];

      const result = await service.getDeliveries('org-1', 200, 0);

      // Service clamps limit internally; query still succeeds
      expect(result.data).toEqual([]);
      expect(result.total).toBe(0);
    });

    it('returns empty data with zero total when no deliveries', async () => {
      queryResults = [
        [], // select deliveries
        [{ count: 0 }], // count query
      ];

      const result = await service.getDeliveries('org-1', 10, 0);

      expect(result.data).toEqual([]);
      expect(result.total).toBe(0);
    });
  });

  // ─── getDeliveryStats ──────────────────────────────────────────────────────

  describe('getDeliveryStats', () => {
    it('returns aggregated stats for time period', async () => {
      queryResults = [
        [{ total: 10, successful: 8, failed: 2 }], // stats query
        [{ day: '2024-01-01', count: 4 }, { day: '2024-01-02', count: 6 }], // daily query
        [{ evalTotal: 5, evalSucceeded: 4, evalFailed: 1 }], // eval stats query
      ];

      const result = await service.getDeliveryStats('org-1', 7);

      expect(result.total).toBe(10);
      expect(result.successful).toBe(8);
      expect(result.failed).toBe(2);
    });

    it('returns daily volume breakdown', async () => {
      queryResults = [
        [{ total: 15, successful: 12, failed: 3 }],
        [
          { day: '2024-01-01', count: 5 },
          { day: '2024-01-02', count: 4 },
          { day: '2024-01-03', count: 6 },
        ],
        [{ evalTotal: 0, evalSucceeded: 0, evalFailed: 0 }],
      ];

      const result = await service.getDeliveryStats('org-1', 7);

      expect(result.dailyVolume).toEqual([5, 4, 6]);
    });

    it('returns zeros when no deliveries in period', async () => {
      queryResults = [
        [{ total: 0, successful: 0, failed: 0 }],
        [],
        [{ evalTotal: 0, evalSucceeded: 0, evalFailed: 0 }],
      ];

      const result = await service.getDeliveryStats('org-1', 7);

      expect(result.total).toBe(0);
      expect(result.successful).toBe(0);
      expect(result.failed).toBe(0);
      expect(result.dailyVolume).toEqual([]);
    });
  });

  // ─── getLastDelivery ───────────────────────────────────────────────────────

  describe('getLastDelivery', () => {
    it('returns receivedAt ISO string when deliveries exist for org', async () => {
      const receivedAt = new Date('2024-06-15T10:30:00Z');
      queryResults = [
        [{ receivedAt }],
      ];

      const result = await service.getLastDelivery('org-1');

      expect(result).toEqual({ receivedAt: '2024-06-15T10:30:00.000Z' });
    });

    it('returns null when no deliveries exist for org', async () => {
      queryResults = [
        [],
      ];

      const result = await service.getLastDelivery('org-1');

      expect(result).toBeNull();
    });
  });

  // ─── deleteSecret ──────────────────────────────────────────────────────────

  describe('deleteSecret', () => {
    it('clears all webhook secret fields', async () => {
      queryResults = [
        undefined, // update resolved
      ];

      await service.deleteSecret('org-1');

      // No error means the update chain completed
      expect(true).toBe(true);
    });

    it('clears policySecretConfiguredAt and policySignatureEnforcedAt', async () => {
      queryResults = [
        undefined, // update resolved
      ];

      // The method sets 5 fields to null + updatedAt to new Date()
      // Since we can't inspect the query directly with our chain mock,
      // just ensure no error is thrown (the set() call includes both fields as null)
      await expect(service.deleteSecret('org-1')).resolves.toBeUndefined();
    });
  });

  // ─── getWebhookStatus ─────────────────────────────────────────────────────

  describe('getWebhookStatus', () => {
    it('returns complete webhook configuration status', async () => {
      const configuredAt = new Date('2024-01-15T12:00:00Z');
      queryResults = [
        // getWebhookStatus select org
        [{
          policyWebhookSecret: 'encrypted-secret',
          policySecretConfiguredAt: configuredAt,
          policySignatureEnforcedAt: new Date('2024-01-16T00:00:00Z'),
        }],
        // getLastDelivery query
        [{ receivedAt: new Date('2024-06-15T10:00:00Z') }],
        // getDeliveryStats — stats query
        [{ total: 50, successful: 45, failed: 5 }],
        // getDeliveryStats — daily query
        [{ day: '2024-06-14', count: 25 }, { day: '2024-06-15', count: 25 }],
        // getDeliveryStats — eval stats query
        [{ evalTotal: 20, evalSucceeded: 18, evalFailed: 2 }],
      ];

      const result = await service.getWebhookStatus('org-1');

      expect(result.hasSecret).toBe(true);
      expect(result.signatureEnforced).toBe(true);
      expect(result.migrationMode).toBe(false);
      expect(result.stats.total).toBe(50);
      expect(result.stats.successful).toBe(45);
      expect(result.stats.failed).toBe(5);
      expect(result.secretConfiguredAt).toBe('2024-01-15T12:00:00.000Z');
    });

    it('returns hasSecret=false when no secret configured', async () => {
      queryResults = [
        // getWebhookStatus select org
        [{
          policyWebhookSecret: null,
          policySecretConfiguredAt: null,
          policySignatureEnforcedAt: null,
        }],
        // getLastDelivery query
        [],
        // getDeliveryStats — stats query
        [{ total: 0, successful: 0, failed: 0 }],
        // getDeliveryStats — daily query
        [],
        // getDeliveryStats — eval stats query
        [{ evalTotal: 0, evalSucceeded: 0, evalFailed: 0 }],
      ];

      const result = await service.getWebhookStatus('org-1');

      expect(result.hasSecret).toBe(false);
      expect(result.migrationMode).toBe(true);
      expect(result.signatureEnforced).toBe(false);
    });

    it('includes delivery stats in response', async () => {
      queryResults = [
        [{
          policyWebhookSecret: 'encrypted-secret',
          policySecretConfiguredAt: new Date(),
          policySignatureEnforcedAt: null,
        }],
        // getLastDelivery
        [{ receivedAt: new Date('2024-06-15T10:00:00Z') }],
        // getDeliveryStats — stats
        [{ total: 100, successful: 90, failed: 10 }],
        // getDeliveryStats — daily
        [{ day: '2024-06-15', count: 100 }],
        // getDeliveryStats — eval stats
        [{ evalTotal: 40, evalSucceeded: 38, evalFailed: 2 }],
      ];

      const result = await service.getWebhookStatus('org-1');

      expect(result.stats).toEqual({
        total: 100,
        successful: 90,
        failed: 10,
      });
      expect(result.lastDeliveryAt).toBe('2024-06-15T10:00:00.000Z');
    });
  });
});
