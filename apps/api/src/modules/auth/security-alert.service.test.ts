import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getDb } from '@tinyops/db';
import { processMeta } from '../../common/process-meta';
import { SecurityAlertService } from './security-alert.service';

vi.mock('@tinyops/db', () => ({
  getDb: vi.fn(),
  organizations: {
    id: 'organizations.id',
    name: 'organizations.name',
    securityAlertConfig: 'organizations.securityAlertConfig',
  },
  orgMembers: { userId: 'orgMembers.userId', orgId: 'orgMembers.orgId', role: 'orgMembers.role' },
  users: { id: 'users.id', email: 'users.email' },
}));

vi.mock('drizzle-orm', () => ({ eq: vi.fn() }));

vi.mock('../../common/logger', () => ({
  logger: { child: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }) },
}));

vi.mock('../../common/app-config', () => ({
  appConfig: { frontendUrl: 'https://app.tinyops.cc' },
}));

vi.mock('../../common/process-meta', () => ({
  processMeta: { restartCount: 0 },
}));

function createMockRedis() {
  return {
    incr: vi.fn().mockResolvedValue(1),
    expire: vi.fn().mockResolvedValue(1),
    get: vi.fn().mockResolvedValue(null),
    set: vi.fn().mockResolvedValue('OK'),
  };
}

function createMockNotifications() {
  return {
    notify: vi.fn().mockResolvedValue({ sent: 1, failed: 0 }),
  };
}

function createMockFailedOps() {
  return {
    record: vi.fn().mockResolvedValue(undefined),
  };
}

function createMockDbChain() {
  return {
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue([]),
    update: vi.fn().mockReturnThis(),
    set: vi.fn().mockReturnThis(),
  };
}

describe('SecurityAlertService', () => {
  let service: SecurityAlertService;
  let mockRedis: ReturnType<typeof createMockRedis>;
  let mockNotifications: ReturnType<typeof createMockNotifications>;
  let mockFailedOps: ReturnType<typeof createMockFailedOps>;
  let mockDbChain: ReturnType<typeof createMockDbChain>;

  beforeEach(() => {
    vi.useFakeTimers();
    mockRedis = createMockRedis();
    mockNotifications = createMockNotifications();
    mockFailedOps = createMockFailedOps();
    mockDbChain = createMockDbChain();
    (getDb as ReturnType<typeof vi.fn>).mockReturnValue(mockDbChain);
    vi.mocked(processMeta).restartCount = 0;
    service = new SecurityAlertService(mockRedis as any, mockNotifications as any, mockFailedOps as any);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('onModuleInit', () => {
    it('sends reset notifications when restartCount > 0 AND redis is null', async () => {
      vi.mocked(processMeta).restartCount = 1;
      const serviceNoRedis = new SecurityAlertService(null as any, mockNotifications as any, mockFailedOps as any);

      // Return one org from DB
      mockDbChain.limit.mockResolvedValueOnce([
        { id: 'org-1', securityAlertConfig: { enabled: true } },
      ]);

      await serviceNoRedis.onModuleInit();

      expect(mockNotifications.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          orgId: 'org-1',
          category: 'security',
          severity: 'warning',
        }),
      );
    });

    it('does NOT send notifications when restartCount === 0', async () => {
      vi.mocked(processMeta).restartCount = 0;
      const serviceNoRedis = new SecurityAlertService(null as any, mockNotifications as any, mockFailedOps as any);

      await serviceNoRedis.onModuleInit();

      expect(mockNotifications.notify).not.toHaveBeenCalled();
    });

    it('does NOT send notifications when redis is available', async () => {
      vi.mocked(processMeta).restartCount = 1;
      // service already has mockRedis (non-null)

      await service.onModuleInit();

      expect(mockNotifications.notify).not.toHaveBeenCalled();
    });

    it('handles DB failure gracefully during init', async () => {
      vi.mocked(processMeta).restartCount = 1;
      const serviceNoRedis = new SecurityAlertService(null as any, mockNotifications as any, mockFailedOps as any);

      mockDbChain.limit.mockRejectedValueOnce(new Error('DB connection failed'));

      // Should not throw
      await expect(serviceNoRedis.onModuleInit()).resolves.toBeUndefined();
      expect(mockNotifications.notify).not.toHaveBeenCalled();
    });
  });

  describe('onTokenRejected', () => {
    it('skips processing for orgId "system"', async () => {
      await service.onTokenRejected('system', { ip: '1.2.3.4' });

      expect(mockRedis.incr).not.toHaveBeenCalled();
      expect(mockNotifications.notify).not.toHaveBeenCalled();
    });

    it('skips when config.enabled is false', async () => {
      // getOrgSecurityConfig query returns disabled config
      mockDbChain.limit.mockResolvedValueOnce([
        { securityAlertConfig: { enabled: false, tokenRejectionThreshold: 5, notifyRoles: ['owner'], alertCooldownHours: 4 } },
      ]);

      await service.onTokenRejected('org-1', { ip: '1.2.3.4' });

      expect(mockRedis.incr).not.toHaveBeenCalled();
      expect(mockNotifications.notify).not.toHaveBeenCalled();
    });

    it('increments counter via Redis', async () => {
      // getOrgSecurityConfig returns default (enabled)
      mockDbChain.limit.mockResolvedValueOnce([
        { securityAlertConfig: null },
      ]);
      mockRedis.incr.mockResolvedValueOnce(1);

      await service.onTokenRejected('org-1', { ip: '1.2.3.4' });

      expect(mockRedis.incr).toHaveBeenCalledWith('security:rejections:org-1');
    });

    it('uses fallback counter when Redis fails', async () => {
      // getOrgSecurityConfig returns default
      mockDbChain.limit.mockResolvedValueOnce([{ securityAlertConfig: null }]);
      mockRedis.incr.mockRejectedValueOnce(new Error('Redis down'));

      await service.onTokenRejected('org-1', { ip: '1.2.3.4' });

      // Should not throw — falls back to in-memory
      // Verify by calling again — fallback counter should increment
      mockDbChain.limit.mockResolvedValueOnce([{ securityAlertConfig: null }]);
      mockRedis.incr.mockRejectedValueOnce(new Error('Redis down'));

      await service.onTokenRejected('org-1', { ip: '1.2.3.4' });

      // Access internal state to verify fallback was used
      const fallbackCounts = (service as any).fallbackCounts;
      const entry = fallbackCounts.get('org-1');
      expect(entry).toBeDefined();
      expect(entry.count).toBe(2);
    });

    it('sends alert when count >= threshold (5) AND not in cooldown', async () => {
      // getOrgSecurityConfig returns default (threshold=5)
      mockDbChain.limit.mockResolvedValueOnce([{ securityAlertConfig: null }]);
      // Redis incr returns 5 (threshold met)
      mockRedis.incr.mockResolvedValueOnce(5);
      // Redis cooldown check returns null (not in cooldown)
      mockRedis.get.mockResolvedValueOnce(null);
      // sendSecurityAlert: org query returns org
      mockDbChain.limit.mockResolvedValueOnce([{ name: 'My Org' }]);
      // sendSecurityAlert: members query
      mockDbChain.limit.mockResolvedValueOnce([
        { userId: 'user-1', email: 'owner@org.com', role: 'owner' },
      ]);

      await service.onTokenRejected('org-1', { ip: '10.0.0.1' });

      expect(mockNotifications.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          orgId: 'org-1',
          category: 'security',
          severity: 'danger',
        }),
      );
    });

    it('does NOT send alert when count < threshold', async () => {
      // getOrgSecurityConfig returns default (threshold=5)
      mockDbChain.limit.mockResolvedValueOnce([{ securityAlertConfig: null }]);
      // Redis incr returns 3 (below threshold)
      mockRedis.incr.mockResolvedValueOnce(3);

      await service.onTokenRejected('org-1', { ip: '1.2.3.4' });

      expect(mockNotifications.notify).not.toHaveBeenCalled();
    });

    it('does NOT send alert when in cooldown', async () => {
      // getOrgSecurityConfig returns default
      mockDbChain.limit.mockResolvedValueOnce([{ securityAlertConfig: null }]);
      // Redis incr returns 5 (threshold met)
      mockRedis.incr.mockResolvedValueOnce(5);
      // Redis cooldown check returns non-null (in cooldown)
      mockRedis.get.mockResolvedValueOnce(String(Date.now()));

      await service.onTokenRejected('org-1', { ip: '1.2.3.4' });

      // notify should NOT be called for security alert
      expect(mockNotifications.notify).not.toHaveBeenCalled();
    });

    it('marks cooldown after successful alert delivery', async () => {
      // getOrgSecurityConfig returns default
      mockDbChain.limit.mockResolvedValueOnce([{ securityAlertConfig: null }]);
      // Redis incr returns 5 (threshold met)
      mockRedis.incr.mockResolvedValueOnce(5);
      // Redis cooldown check returns null (not in cooldown)
      mockRedis.get.mockResolvedValueOnce(null);
      // sendSecurityAlert: org query returns org
      mockDbChain.limit.mockResolvedValueOnce([{ name: 'Test Org' }]);
      // sendSecurityAlert: members query
      mockDbChain.limit.mockResolvedValueOnce([
        { userId: 'user-1', email: 'admin@org.com', role: 'owner' },
      ]);
      // notify returns success
      mockNotifications.notify.mockResolvedValueOnce({ sent: 1, failed: 0 });

      await service.onTokenRejected('org-1', { ip: '10.0.0.1' });

      // markAlerted calls getOrgSecurityConfig again, then Redis set
      // The second getOrgSecurityConfig call
      mockDbChain.limit.mockResolvedValueOnce([{ securityAlertConfig: null }]);

      expect(mockRedis.set).toHaveBeenCalledWith(
        'security:lastalert:org-1',
        expect.any(String),
        'EX',
        expect.any(Number),
      );
    });
  });

  describe('sendSecurityAlert', () => {
    // Access private method via casting
    async function callSendSecurityAlert(
      svc: SecurityAlertService,
      orgId: string,
      notifyRoles: ('owner' | 'admin')[],
      data: { eventSummary: string; count: number; metadata: Record<string, unknown> },
    ) {
      return (svc as any).sendSecurityAlert(orgId, notifyRoles, data);
    }

    it('returns false when org not found in DB', async () => {
      // org query returns empty
      mockDbChain.limit.mockResolvedValueOnce([]);

      const result = await callSendSecurityAlert(service, 'org-missing', ['owner'], {
        eventSummary: 'failed authentication attempts',
        count: 5,
        metadata: {},
      });

      expect(result).toBe(false);
      expect(mockNotifications.notify).not.toHaveBeenCalled();
    });

    it('returns false when no recipients match notifyRoles', async () => {
      // org query returns org
      mockDbChain.limit.mockResolvedValueOnce([{ name: 'My Org' }]);
      // members query returns members but with non-matching roles
      mockDbChain.limit.mockResolvedValueOnce([
        { userId: 'user-1', email: 'dev@org.com', role: 'member' },
        { userId: 'user-2', email: 'viewer@org.com', role: 'viewer' },
      ]);

      const result = await callSendSecurityAlert(service, 'org-1', ['owner'], {
        eventSummary: 'failed authentication attempts',
        count: 5,
        metadata: {},
      });

      expect(result).toBe(false);
      expect(mockNotifications.notify).not.toHaveBeenCalled();
    });

    it('records failed operation when all emails fail (sent=0, failed>0)', async () => {
      // org query returns org
      mockDbChain.limit.mockResolvedValueOnce([{ name: 'Failing Org' }]);
      // members query returns matching owner
      mockDbChain.limit.mockResolvedValueOnce([
        { userId: 'user-1', email: 'owner@org.com', role: 'owner' },
      ]);
      // notify returns all failed
      mockNotifications.notify.mockResolvedValueOnce({ sent: 0, failed: 1 });
      // Secondary notification
      mockNotifications.notify.mockResolvedValueOnce({ sent: 1, failed: 0 });

      const result = await callSendSecurityAlert(service, 'org-1', ['owner'], {
        eventSummary: 'failed authentication attempts',
        count: 5,
        metadata: { ip: '10.0.0.1' },
      });

      expect(result).toBe(false);
      expect(mockFailedOps.record).toHaveBeenCalledWith(
        expect.objectContaining({
          orgId: 'org-1',
          category: 'security_alert',
          operation: 'send_security_alert',
          severity: 'critical',
        }),
      );
    });

    it('sends secondary in-app notification on delivery failure', async () => {
      // org query returns org
      mockDbChain.limit.mockResolvedValueOnce([{ name: 'Test Org' }]);
      // members query returns matching owner
      mockDbChain.limit.mockResolvedValueOnce([
        { userId: 'user-1', email: 'owner@org.com', role: 'owner' },
      ]);
      // first notify (security alert email) returns all failed
      mockNotifications.notify.mockResolvedValueOnce({ sent: 0, failed: 1 });
      // second notify (secondary in-app) succeeds
      mockNotifications.notify.mockResolvedValueOnce({ sent: 1, failed: 0 });

      await callSendSecurityAlert(service, 'org-1', ['owner'], {
        eventSummary: 'failed authentication attempts',
        count: 5,
        metadata: {},
      });

      // Second call to notify is the fallback in-app notification
      expect(mockNotifications.notify).toHaveBeenCalledTimes(2);
      expect(mockNotifications.notify).toHaveBeenLastCalledWith(
        expect.objectContaining({
          orgId: 'org-1',
          category: 'system_alerts',
          severity: 'danger',
          title: 'Security alert email could not be delivered',
        }),
      );
    });
  });

  describe('cooldown interaction', () => {
    async function callSendSecurityAlert(
      svc: SecurityAlertService,
      orgId: string,
      notifyRoles: ('owner' | 'admin')[],
      data: { eventSummary: string; count: number; metadata: Record<string, unknown> },
    ) {
      return (svc as any).sendSecurityAlert(orgId, notifyRoles, data);
    }

    it('does NOT mark cooldown when sendSecurityAlert returns false', async () => {
      // getOrgSecurityConfig returns default
      mockDbChain.limit.mockResolvedValueOnce([{ securityAlertConfig: null }]);
      // Redis incr returns 5 (threshold met)
      mockRedis.incr.mockResolvedValueOnce(5);
      // Redis cooldown check returns null (not in cooldown)
      mockRedis.get.mockResolvedValueOnce(null);
      // sendSecurityAlert: org query returns empty (org not found => returns false)
      mockDbChain.limit.mockResolvedValueOnce([]);

      await service.onTokenRejected('org-not-found', { ip: '1.2.3.4' });

      // markAlerted should NOT be called — no Redis set
      expect(mockRedis.set).not.toHaveBeenCalledWith(
        expect.stringContaining('security:lastalert:'),
        expect.any(String),
        'EX',
        expect.any(Number),
      );
    });

    it('marks cooldown only after confirmed successful delivery', async () => {
      // getOrgSecurityConfig returns default
      mockDbChain.limit.mockResolvedValueOnce([{ securityAlertConfig: null }]);
      // Redis incr returns 5 (threshold met)
      mockRedis.incr.mockResolvedValueOnce(5);
      // Redis cooldown check returns null (not in cooldown)
      mockRedis.get.mockResolvedValueOnce(null);
      // sendSecurityAlert: org query
      mockDbChain.limit.mockResolvedValueOnce([{ name: 'Success Org' }]);
      // sendSecurityAlert: members query
      mockDbChain.limit.mockResolvedValueOnce([
        { userId: 'user-1', email: 'owner@org.com', role: 'owner' },
      ]);
      // notify returns success
      mockNotifications.notify.mockResolvedValueOnce({ sent: 1, failed: 0 });
      // markAlerted calls getOrgSecurityConfig internally
      mockDbChain.limit.mockResolvedValueOnce([{ securityAlertConfig: null }]);

      await service.onTokenRejected('org-success', { ip: '10.0.0.1' });

      // Verify cooldown was marked via Redis set
      expect(mockRedis.set).toHaveBeenCalledWith(
        'security:lastalert:org-success',
        expect.any(String),
        'EX',
        expect.any(Number),
      );

      // Also verify in-memory cooldown was set
      const lastAlertSent = (service as any).lastAlertSent;
      expect(lastAlertSent.get('org-success')).toBeDefined();
    });
  });

  describe('getOrgSecurityConfig', () => {
    it('returns DEFAULT_CONFIG when DB query throws', async () => {
      mockDbChain.limit.mockRejectedValueOnce(new Error('DB connection failed'));

      const config = await service.getOrgSecurityConfig('org-1');

      expect(config).toEqual({
        enabled: true,
        tokenRejectionThreshold: 5,
        notifyRoles: ['owner'],
        alertCooldownHours: 4,
      });
    });
  });

  describe('updateSecurityConfig', () => {
    it('merges partial updates with existing config', async () => {
      // getOrgSecurityConfig returns existing config
      mockDbChain.limit.mockResolvedValueOnce([
        {
          securityAlertConfig: {
            enabled: true,
            tokenRejectionThreshold: 5,
            notifyRoles: ['owner'],
            alertCooldownHours: 4,
          },
        },
      ]);

      const result = await service.updateSecurityConfig('org-1', {
        tokenRejectionThreshold: 10,
        notifyRoles: ['owner', 'admin'],
      });

      expect(result).toEqual({
        enabled: true,
        tokenRejectionThreshold: 10,
        notifyRoles: ['owner', 'admin'],
        alertCooldownHours: 4,
      });
    });

    it('returns merged config after successful DB write', async () => {
      // getOrgSecurityConfig returns default (no config stored)
      mockDbChain.limit.mockResolvedValueOnce([{ securityAlertConfig: null }]);

      const result = await service.updateSecurityConfig('org-1', {
        enabled: false,
      });

      expect(result).toEqual({
        enabled: false,
        tokenRejectionThreshold: 5,
        notifyRoles: ['owner'],
        alertCooldownHours: 4,
      });
      // Verify DB update was called
      expect(mockDbChain.update).toHaveBeenCalled();
      expect(mockDbChain.set).toHaveBeenCalledWith(
        expect.objectContaining({
          securityAlertConfig: result,
        }),
      );
    });
  });

  describe('incrementFallbackCounter', () => {
    it('resets window after 3600ms expiry (use fake timers)', async () => {
      const serviceNoRedis = new SecurityAlertService(null as any, mockNotifications as any, mockFailedOps as any);

      // First call: count = 1
      const incrementFallback = (serviceNoRedis as any).incrementFallbackCounter.bind(serviceNoRedis);
      const count1 = incrementFallback('org-timer');
      expect(count1).toBe(1);

      // Second call: count = 2
      const count2 = incrementFallback('org-timer');
      expect(count2).toBe(2);

      // Advance past the 3600s TTL
      vi.advanceTimersByTime(3_600_001);

      // After expiry, the window should reset — count starts back at 1
      const count3 = incrementFallback('org-timer');
      expect(count3).toBe(1);
    });
  });
});
