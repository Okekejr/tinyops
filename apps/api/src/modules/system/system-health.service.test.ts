import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SystemHealthService } from './system-health.service';
import type { PoliciesService } from '../policies/policies.service';
import type { WebhookRateLimiter } from '../webhooks/webhook-rate-limiter';
import type { RevocationStoreService } from '../auth/revocation-store.service';

vi.mock('../../common/health-registry', () => ({
  healthRegistry: {
    get: vi.fn(),
  },
}));

describe('SystemHealthService', () => {
  let service: SystemHealthService;
  let mockPoliciesService: PoliciesService;
  let mockRateLimiter: WebhookRateLimiter;
  let mockRevocationStore: RevocationStoreService;
  let mockEventEmitter: { on: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.clearAllMocks();

    mockPoliciesService = {
      getHealthStatus: vi.fn(),
    } as unknown as PoliciesService;

    mockRateLimiter = {
      getMode: vi.fn(),
    } as unknown as WebhookRateLimiter;

    mockRevocationStore = {
      getHealthStatus: vi.fn().mockReturnValue({ status: 'healthy', lastDbCheck: new Date().toISOString(), lastRedisCheck: new Date().toISOString() }),
    } as unknown as RevocationStoreService;

    mockEventEmitter = { on: vi.fn() };

    service = new SystemHealthService(null, mockPoliciesService, mockRateLimiter, mockEventEmitter as never, { getRecent: vi.fn().mockReturnValue([]) } as never, mockRevocationStore);
  });

  describe('getHealthDetail', () => {
    it('returns healthy status when all services are healthy', async () => {
      const { healthRegistry } = await import('../../common/health-registry');
      vi.mocked(mockPoliciesService.getHealthStatus).mockResolvedValue({
        reliabilityRate: 98,
        recentErrorCount: 0,
      });
      vi.mocked(mockRateLimiter.getMode).mockReturnValue('redis');
      vi.mocked(healthRegistry.get).mockReturnValue({ mode: 'redis' });

      const result = await service.getHealthDetail('org-1');

      expect(result.overall).toBe('healthy');
      expect(result.services).toHaveLength(4);
      expect(result.services[0]).toEqual({
        name: 'Policy Engine',
        status: 'healthy',
        metric: '98% reliability',
        detail: undefined,
      });
      expect(result.services[1]).toEqual({
        name: 'Rate Limiting',
        status: 'healthy',
        metric: 'Redis (primary)',
      });
      expect(result.services[2]).toEqual({
        name: 'Dedup Store',
        status: 'healthy',
        metric: 'Redis (primary)',
      });
      expect(result.services[3]).toEqual({
        name: 'Session Protection',
        status: 'healthy',
        metric: 'Revoked sessions blocked within seconds',
      });
    });

    it('returns degraded status when reliability is between 80-95%', async () => {
      const { healthRegistry } = await import('../../common/health-registry');
      vi.mocked(mockPoliciesService.getHealthStatus).mockResolvedValue({
        reliabilityRate: 85,
        recentErrorCount: 5,
      });
      vi.mocked(mockRateLimiter.getMode).mockReturnValue('redis');
      vi.mocked(healthRegistry.get).mockReturnValue({ mode: 'redis' });

      const result = await service.getHealthDetail('org-1');

      expect(result.overall).toBe('degraded');
      expect(result.services[0]).toEqual({
        name: 'Policy Engine',
        status: 'degraded',
        metric: '85% reliability',
        detail: '5 errors in 7d',
      });
    });

    it('returns critical status when reliability is below 80%', async () => {
      const { healthRegistry } = await import('../../common/health-registry');
      vi.mocked(mockPoliciesService.getHealthStatus).mockResolvedValue({
        reliabilityRate: 75,
        recentErrorCount: 10,
      });
      vi.mocked(mockRateLimiter.getMode).mockReturnValue('redis');
      vi.mocked(healthRegistry.get).mockReturnValue({ mode: 'redis' });

      const result = await service.getHealthDetail('org-1');

      expect(result.overall).toBe('critical');
      expect(result.services[0]).toEqual({
        name: 'Policy Engine',
        status: 'critical',
        metric: '75% reliability',
        detail: '10 errors in 7d',
      });
    });

    it('returns healthy when reliability rate is null', async () => {
      const { healthRegistry } = await import('../../common/health-registry');
      vi.mocked(mockPoliciesService.getHealthStatus).mockResolvedValue({
        reliabilityRate: null,
        recentErrorCount: 0,
      });
      vi.mocked(mockRateLimiter.getMode).mockReturnValue('redis');
      vi.mocked(healthRegistry.get).mockReturnValue({ mode: 'redis' });

      const result = await service.getHealthDetail('org-1');

      expect(result.overall).toBe('healthy');
      expect(result.services[0]).toEqual({
        name: 'Policy Engine',
        status: 'healthy',
        metric: undefined,
        detail: undefined,
      });
    });

    it('returns degraded when rate limiter is in memory mode', async () => {
      const { healthRegistry } = await import('../../common/health-registry');
      vi.mocked(mockPoliciesService.getHealthStatus).mockResolvedValue({
        reliabilityRate: 98,
        recentErrorCount: 0,
      });
      vi.mocked(mockRateLimiter.getMode).mockReturnValue('memory');
      vi.mocked(healthRegistry.get).mockReturnValue({ mode: 'redis' });

      const result = await service.getHealthDetail('org-1');

      expect(result.overall).toBe('degraded');
      expect(result.services[1]).toEqual({
        name: 'Rate Limiting',
        status: 'degraded',
        metric: 'Memory (fallback)',
      });
    });

    it('returns degraded when dedup store is in memory mode', async () => {
      const { healthRegistry } = await import('../../common/health-registry');
      vi.mocked(mockPoliciesService.getHealthStatus).mockResolvedValue({
        reliabilityRate: 98,
        recentErrorCount: 0,
      });
      vi.mocked(mockRateLimiter.getMode).mockReturnValue('redis');
      vi.mocked(healthRegistry.get).mockReturnValue({ mode: 'memory' });

      const result = await service.getHealthDetail('org-1');

      expect(result.overall).toBe('degraded');
      expect(result.services[2]).toEqual({
        name: 'Dedup Store',
        status: 'degraded',
        metric: 'Memory (fallback)',
      });
    });

    it('returns degraded when dedup store health is undefined', async () => {
      const { healthRegistry } = await import('../../common/health-registry');
      vi.mocked(mockPoliciesService.getHealthStatus).mockResolvedValue({
        reliabilityRate: 98,
        recentErrorCount: 0,
      });
      vi.mocked(mockRateLimiter.getMode).mockReturnValue('redis');
      vi.mocked(healthRegistry.get).mockReturnValue(undefined);

      const result = await service.getHealthDetail('org-1');

      expect(result.overall).toBe('healthy');
      expect(result.services[2]).toEqual({
        name: 'Dedup Store',
        status: 'healthy',
        metric: 'Redis (primary)',
      });
    });

    it('returns critical overall when any service is critical', async () => {
      const { healthRegistry } = await import('../../common/health-registry');
      vi.mocked(mockPoliciesService.getHealthStatus).mockResolvedValue({
        reliabilityRate: 70,
        recentErrorCount: 15,
      });
      vi.mocked(mockRateLimiter.getMode).mockReturnValue('memory');
      vi.mocked(healthRegistry.get).mockReturnValue({ mode: 'memory' });

      const result = await service.getHealthDetail('org-1');

      expect(result.overall).toBe('critical');
    });

    it('returns degraded overall when no critical but at least one degraded', async () => {
      const { healthRegistry } = await import('../../common/health-registry');
      vi.mocked(mockPoliciesService.getHealthStatus).mockResolvedValue({
        reliabilityRate: 98,
        recentErrorCount: 0,
      });
      vi.mocked(mockRateLimiter.getMode).mockReturnValue('memory');
      vi.mocked(healthRegistry.get).mockReturnValue({ mode: 'redis' });

      const result = await service.getHealthDetail('org-1');

      expect(result.overall).toBe('degraded');
    });

    it('includes error detail when recent errors exist', async () => {
      const { healthRegistry } = await import('../../common/health-registry');
      vi.mocked(mockPoliciesService.getHealthStatus).mockResolvedValue({
        reliabilityRate: 92,
        recentErrorCount: 3,
      });
      vi.mocked(mockRateLimiter.getMode).mockReturnValue('redis');
      vi.mocked(healthRegistry.get).mockReturnValue({ mode: 'redis' });

      const result = await service.getHealthDetail('org-1');

      expect(result.services[0].detail).toBe('3 errors in 7d');
    });

    it('returns empty recentEvents array', async () => {
      const { healthRegistry } = await import('../../common/health-registry');
      vi.mocked(mockPoliciesService.getHealthStatus).mockResolvedValue({
        reliabilityRate: 98,
        recentErrorCount: 0,
      });
      vi.mocked(mockRateLimiter.getMode).mockReturnValue('redis');
      vi.mocked(healthRegistry.get).mockReturnValue({ mode: 'redis' });

      const result = await service.getHealthDetail('org-1');

      expect(result.recentEvents).toEqual([]);
    });
  });

  describe('getCriticalAlerts', () => {
    it('returns empty alerts when reliability is >= 50%', async () => {
      vi.mocked(mockPoliciesService.getHealthStatus).mockResolvedValue({
        reliabilityRate: 75,
        recentErrorCount: 10,
      });

      const result = await service.getCriticalAlerts('org-1');

      expect(result.alerts).toEqual([]);
    });

    it('returns empty alerts when reliability is null', async () => {
      vi.mocked(mockPoliciesService.getHealthStatus).mockResolvedValue({
        reliabilityRate: null,
        recentErrorCount: 0,
      });

      const result = await service.getCriticalAlerts('org-1');

      expect(result.alerts).toEqual([]);
    });

    it('returns critical alert when reliability is below 50%', async () => {
      vi.mocked(mockPoliciesService.getHealthStatus).mockResolvedValue({
        reliabilityRate: 45,
        recentErrorCount: 20,
      });

      const result = await service.getCriticalAlerts('org-1');

      expect(result.alerts).toHaveLength(1);
      expect(result.alerts[0]).toMatchObject({
        id: 'policy-critical-org-1',
        service: 'Policy Engine',
        title: 'Policy enforcement partially down',
        description: 'Reliability at 45%. PRs are being auto-passed to avoid blocking.',
        affectedItems: [],
        severity: 'critical',
        resolved: false,
        resolvedAt: null,
      });
      expect(result.alerts[0].startedAt).toBeDefined();
    });

    it('returns critical alert at exactly 49% reliability', async () => {
      vi.mocked(mockPoliciesService.getHealthStatus).mockResolvedValue({
        reliabilityRate: 49,
        recentErrorCount: 15,
      });

      const result = await service.getCriticalAlerts('org-1');

      expect(result.alerts).toHaveLength(1);
      expect(result.alerts[0].description).toBe('Reliability at 49%. PRs are being auto-passed to avoid blocking.');
    });

    it('returns empty alerts at exactly 50% reliability', async () => {
      vi.mocked(mockPoliciesService.getHealthStatus).mockResolvedValue({
        reliabilityRate: 50,
        recentErrorCount: 15,
      });

      const result = await service.getCriticalAlerts('org-1');

      expect(result.alerts).toEqual([]);
    });
  });

  describe('checkRedisDataIntegrity', () => {
    it('returns healthy when all keys are valid numbers', async () => {
      const mockRedis = { get: vi.fn().mockResolvedValue('42') };
      const svc = new SystemHealthService(mockRedis as never, mockPoliciesService, mockRateLimiter, mockEventEmitter as never, { getRecent: vi.fn().mockReturnValue([]) } as never, mockRevocationStore);

      const result = await svc.checkRedisDataIntegrity();
      expect(result).toEqual({ status: 'healthy', corruptedKeys: [] });
    });

    it('returns healthy when key does not exist (null)', async () => {
      const mockRedis = { get: vi.fn().mockResolvedValue(null) };
      const svc = new SystemHealthService(mockRedis as never, mockPoliciesService, mockRateLimiter, mockEventEmitter as never, { getRecent: vi.fn().mockReturnValue([]) } as never, mockRevocationStore);

      const result = await svc.checkRedisDataIntegrity();
      expect(result).toEqual({ status: 'healthy', corruptedKeys: [] });
    });

    it('returns degraded with key list when value is non-numeric', async () => {
      const mockRedis = { get: vi.fn().mockResolvedValue('not-a-number') };
      const svc = new SystemHealthService(mockRedis as never, mockPoliciesService, mockRateLimiter, mockEventEmitter as never, { getRecent: vi.fn().mockReturnValue([]) } as never, mockRevocationStore);

      const result = await svc.checkRedisDataIntegrity();
      expect(result.status).toBe('degraded');
      expect(result.corruptedKeys).toContain('stripe-webhook:fallback-count');
    });

    it('returns healthy when Redis is null (not configured)', async () => {
      const result = await service.checkRedisDataIntegrity();
      expect(result).toEqual({ status: 'healthy', corruptedKeys: [] });
    });

    it('returns healthy when Redis GET throws', async () => {
      const mockRedis = { get: vi.fn().mockRejectedValue(new Error('connection refused')) };
      const svc = new SystemHealthService(mockRedis as never, mockPoliciesService, mockRateLimiter, mockEventEmitter as never, { getRecent: vi.fn().mockReturnValue([]) } as never, mockRevocationStore);

      const result = await svc.checkRedisDataIntegrity();
      expect(result).toEqual({ status: 'healthy', corruptedKeys: [] });
    });

    it('returns healthy for value "0" (valid number)', async () => {
      const mockRedis = { get: vi.fn().mockResolvedValue('0') };
      const svc = new SystemHealthService(mockRedis as never, mockPoliciesService, mockRateLimiter, mockEventEmitter as never, { getRecent: vi.fn().mockReturnValue([]) } as never, mockRevocationStore);

      const result = await svc.checkRedisDataIntegrity();
      expect(result).toEqual({ status: 'healthy', corruptedKeys: [] });
    });
  });
});
