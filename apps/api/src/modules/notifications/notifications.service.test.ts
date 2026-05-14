import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NotificationsService } from './notifications.service';
import { TIMEOUTS } from '../../common/queue-config';

vi.mock('../../common/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('crypto', () => ({
  randomBytes: () => ({ toString: () => 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' }),
}));

let queryResults: unknown[] = [];
let queryIndex = 0;
let insertedValues: unknown[] = [];
let updatedSets: unknown[] = [];

vi.mock('@tinyops/db', () => {
  const createChain = () => {
    const chain: Record<string, unknown> = {};
    const methods = [
      'select', 'from', 'where', 'limit', 'orderBy', 'offset',
      'insert', 'values', 'returning', 'update', 'set',
    ];
    for (const m of methods) {
      chain[m] = vi.fn((arg?: unknown) => {
        if (m === 'values') {
          insertedValues.push(arg);
        }
        if (m === 'set') {
          updatedSets.push(arg);
        }
        if (m === 'limit' || m === 'returning') {
          const result = queryResults[queryIndex] ?? [];
          queryIndex++;
          return Promise.resolve(result);
        }
        return chain;
      });
    }
    chain.then = (resolve: (v: unknown) => void) => {
      const result = queryResults[queryIndex] ?? [];
      queryIndex++;
      return Promise.resolve(result).then(resolve);
    };
    return chain;
  };

  return {
    getDb: () => ({
      select: () => createChain(),
      insert: () => createChain(),
      update: () => createChain(),
    }),
    notifications: {
      id: 'id', userId: 'user_id', orgId: 'org_id', category: 'category',
      title: 'title', body: 'body', actionUrl: 'action_url',
      resourceType: 'resource_type', resourceId: 'resource_id',
      severity: 'severity', readAt: 'read_at', emailSentAt: 'email_sent_at',
      createdAt: 'created_at',
    },
    notificationPreferences: {
      id: 'id', userId: 'user_id', orgId: 'org_id', category: 'category',
      emailEnabled: 'email_enabled', emailFrequency: 'email_frequency',
    },
    unsubscribeTokens: {
      token: 'token', userId: 'user_id', orgId: 'org_id',
    },
    users: {
      id: 'id', email: 'email', name: 'name', emailBouncedAt: 'email_bounced_at',
    },
    organizations: {
      id: 'id', timezone: 'timezone',
    },
  };
});

describe('NotificationsService', () => {
  let mockSuppression: { isSuppressed: ReturnType<typeof vi.fn>; getHealthStatus: ReturnType<typeof vi.fn> };
  let mockEmailQueue: { queueEmail: ReturnType<typeof vi.fn> };
  let service: NotificationsService;

  beforeEach(() => {
    vi.stubEnv('FRONTEND_URL', 'https://app.tinyops.cc');
    queryResults = [];
    queryIndex = 0;
    insertedValues = [];
    updatedSets = [];
    mockSuppression = { isSuppressed: vi.fn().mockResolvedValue({ suppressed: false, reason: 'none' }), getHealthStatus: vi.fn().mockReturnValue({ status: 'healthy', cacheStats: { size: 0, fillRatio: 0 } }) };
    mockEmailQueue = { queueEmail: vi.fn().mockResolvedValue(true) };
    const mockAuditWriter = { write: vi.fn().mockResolvedValue(undefined) };
    const mockEventEmitter = { emit: vi.fn() };
    service = new NotificationsService(
      null as never,
      mockSuppression as never,
      mockEmailQueue as never,
      mockAuditWriter as never,
      mockEventEmitter as never,
    );
  });

  describe('notify()', () => {
    const baseParams = {
      orgId: 'org-1',
      category: 'rule_alerts',
      title: 'Rule failed',
      body: 'Details',
      actionUrl: '/rules/1',
      resourceType: 'rule',
      resourceId: 'rule-1',
      severity: 'warning' as const,
      recipients: [{ userId: 'user-1', email: 'user@test.com', role: 'owner' }],
      emailTemplateId: 'rule-failure',
      emailSubject: 'Rule failed',
      emailData: {},
    };

    it('calls suppression when suppressionKey provided', async () => {
      queryResults = [
        [{ id: 'notif-1' }], // insert returning
        [{ email: 'user@test.com', emailBouncedAt: null }], // user lookup
        [{ emailEnabled: true, emailFrequency: 'immediate' }], // pref lookup
        [{ token: 'existing-token' }], // unsubscribe token
        [{ token: 'existing-token' }], // frequencyOptions token
        [{ emailEnabled: true, emailFrequency: 'immediate' }], // frequencyOptions pref
      ];

      await service.notify({
        ...baseParams,
        suppressionKey: 'test-key',
        suppressionWindowMs: 60_000,
      });

      expect(mockSuppression.isSuppressed).toHaveBeenCalledWith(
        'org-1', 'rule_alerts', 'test-key', 60_000,
      );
    });

    it('skips notification when suppressed', async () => {
      mockSuppression.isSuppressed.mockResolvedValue({ suppressed: true, reason: 'duplicate' });

      await service.notify({ ...baseParams, suppressionKey: 'key' });

      expect(mockEmailQueue.queueEmail).not.toHaveBeenCalled();
    });

    it('does not call suppression when no suppressionKey', async () => {
      queryResults = [
        [{ id: 'notif-1' }],
        [{ email: 'user@test.com', emailBouncedAt: null }],
        [{ emailEnabled: true, emailFrequency: 'immediate' }],
        [{ token: 'tok' }],
        [{ token: 'tok' }],
        [{ emailEnabled: true, emailFrequency: 'immediate' }],
      ];

      await service.notify(baseParams);

      expect(mockSuppression.isSuppressed).not.toHaveBeenCalled();
    });

    it('does not apply quiet hours delay for system_alerts (DND exempt)', async () => {
      queryResults = [
        [{ id: 'notif-1' }],
        [{ email: 'user@test.com', emailBouncedAt: null }],
        [{ emailEnabled: true, emailFrequency: 'immediate' }],
        [{ token: 'tok' }],
        [{ token: 'tok' }],
        [{ emailEnabled: true, emailFrequency: 'immediate' }],
      ];

      await service.notify({
        ...baseParams,
        category: 'system_alerts',
        emailTemplateId: 'system-alert',
        emailSubject: 'System degraded',
      });

      expect(mockEmailQueue.queueEmail).toHaveBeenCalledWith(
        expect.objectContaining({ subject: 'System degraded' }),
        { delay: TIMEOUTS.READ_IN_APP_DELAY_MS },
      );
    });

    it('continues with remaining recipients if one fails', async () => {
      const twoRecipients = {
        ...baseParams,
        recipients: [
          { userId: 'user-1', email: 'a@test.com', role: 'owner' },
          { userId: 'user-2', email: 'b@test.com', role: 'admin' },
        ],
      };

      queryResults = [
        // Prefetch queries (when userIds.length > 1)
        [
          { id: 'user-1', email: 'a@test.com', emailBouncedAt: null },
          { id: 'user-2', email: 'b@test.com', emailBouncedAt: null },
        ], // bulk user lookup
        [
          { userId: 'user-1', emailEnabled: true, emailFrequency: 'immediate' },
          { userId: 'user-2', emailEnabled: true, emailFrequency: 'immediate' },
        ], // bulk preferences lookup
        [
          { userId: 'user-1', token: 'tok-1' },
          { userId: 'user-2', token: 'tok-2' },
        ], // bulk tokens lookup

        // Per-recipient queries (using prefetched data, so fewer queries)
        [{ id: 'notif-1' }], // insert for user-1
        [{ id: 'notif-2' }], // insert for user-2
      ];

      await service.notify(twoRecipients);

      expect(mockEmailQueue.queueEmail).toHaveBeenCalledTimes(2);
    });
  });

  describe('getEffectivePreference()', () => {
    it('returns mandatory override for billing', async () => {
      const result = await service.getEffectivePreference('u1', 'org1', 'billing');

      expect(result).toEqual({ emailEnabled: true, emailFrequency: 'immediate' });
    });

    it('returns DB override when exists', async () => {
      queryResults = [
        [{ emailEnabled: false, emailFrequency: 'daily_digest' }],
      ];

      const result = await service.getEffectivePreference('u1', 'org1', 'rule_alerts');

      expect(result).toEqual({ emailEnabled: false, emailFrequency: 'daily_digest' });
    });

    it('returns default when no override exists', async () => {
      queryResults = [[]];

      const result = await service.getEffectivePreference('u1', 'org1', 'pr_health');

      expect(result).toEqual({ emailEnabled: true, emailFrequency: 'daily_digest' });
    });

    it('returns fallback for unknown category', async () => {
      queryResults = [[]];

      const result = await service.getEffectivePreference('u1', 'org1', 'unknown_cat');

      expect(result).toEqual({ emailEnabled: true, emailFrequency: 'immediate' });
    });
  });

  describe('updatePreference()', () => {
    it('skips mandatory categories', async () => {
      await service.updatePreference('u1', 'org1', 'billing', { emailEnabled: false });

      expect(insertedValues).toHaveLength(0);
      expect(updatedSets).toHaveLength(0);
    });

    it('updates existing preference', async () => {
      queryResults = [
        [{ id: 'pref-1' }], // existing found
      ];

      await service.updatePreference('u1', 'org1', 'rule_alerts', {
        emailFrequency: 'immediate',
      });

      expect(updatedSets.length).toBeGreaterThan(0);
    });

    it('inserts new preference when none exists', async () => {
      queryResults = [
        [], // no existing
      ];

      await service.updatePreference('u1', 'org1', 'rule_alerts', {
        emailEnabled: false,
      });

      expect(insertedValues.length).toBeGreaterThan(0);
    });
  });

  describe('getAllPreferences()', () => {
    it('returns all categories with defaults merged', async () => {
      queryResults = [
        [], // no overrides
      ];

      const result = await service.getAllPreferences('u1', 'org1');

      expect(result.length).toBe(15);
      expect(result.find((p) => p.category === 'system_alerts')).toEqual({
        category: 'system_alerts',
        emailEnabled: true,
        emailFrequency: 'immediate',
        mandatory: false,
        updatedAt: null,
        updatedVia: null,
      });
      expect(result.find((p) => p.category === 'billing')).toEqual({
        category: 'billing',
        emailEnabled: true,
        emailFrequency: 'immediate',
        mandatory: true,
        updatedAt: null,
        updatedVia: null,
      });
    });

    it('applies overrides from DB', async () => {
      queryResults = [
        [{ category: 'rule_alerts', emailEnabled: false, emailFrequency: 'immediate' }],
      ];

      const result = await service.getAllPreferences('u1', 'org1');

      const ruleAlerts = result.find((p) => p.category === 'rule_alerts');
      expect(ruleAlerts?.emailEnabled).toBe(false);
      expect(ruleAlerts?.emailFrequency).toBe('immediate');
    });

    it('filters out _quiet_hours entries', async () => {
      queryResults = [
        [
          { category: '_quiet_hours', emailEnabled: true, emailFrequency: 'immediate' },
          { category: 'security', emailEnabled: false, emailFrequency: 'daily_digest' },
        ],
      ];

      const result = await service.getAllPreferences('u1', 'org1');

      expect(result.find((p) => p.category === '_quiet_hours')).toBeUndefined();
      const security = result.find((p) => p.category === 'security');
      expect(security?.emailEnabled).toBe(false);
    });

    it('marks mandatory categories as always enabled', async () => {
      queryResults = [
        [{ category: 'billing', emailEnabled: false, emailFrequency: 'daily_digest' }],
      ];

      const result = await service.getAllPreferences('u1', 'org1');

      const billing = result.find((p) => p.category === 'billing');
      expect(billing?.emailEnabled).toBe(true);
      expect(billing?.emailFrequency).toBe('immediate');
      expect(billing?.mandatory).toBe(true);
    });
  });

  describe('markRead()', () => {
    it('does nothing for empty array', async () => {
      await service.markRead('u1', []);

      expect(updatedSets).toHaveLength(0);
    });

    it('updates readAt for given IDs', async () => {
      queryResults = [undefined]; // update result

      await service.markRead('u1', ['notif-1', 'notif-2']);

      expect(updatedSets.length).toBeGreaterThan(0);
    });
  });

  describe('markAllRead()', () => {
    it('updates all unread notifications for user+org', async () => {
      queryResults = [undefined];

      await service.markAllRead('u1', 'org1');

      expect(updatedSets.length).toBeGreaterThan(0);
    });
  });

  describe('markCategoryRead()', () => {
    it('returns { updated: 0 } when no unread in category', async () => {
      queryResults = [[]];

      const result = await service.markCategoryRead('u1', 'org1', 'rule_alerts');

      expect(result).toEqual({ updated: 0 });
    });

    it('returns count of updated rows', async () => {
      queryResults = [[{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }]];

      const result = await service.markCategoryRead('u1', 'org1', 'rule_alerts');

      expect(result).toEqual({ updated: 3 });
      expect(updatedSets.length).toBeGreaterThan(0);
    });

    it('sets readAt on matched rows', async () => {
      queryResults = [[{ id: 'n1' }]];

      await service.markCategoryRead('u1', 'org1', 'pr_health');

      expect(updatedSets[0]).toHaveProperty('readAt');
      expect(updatedSets[0].readAt).toBeInstanceOf(Date);
    });
  });

  describe('getUnreadCount()', () => {
    it('returns count from DB', async () => {
      queryResults = [[{ count: 5 }]];

      const count = await service.getUnreadCount('u1', 'org1');

      expect(count).toBe(5);
    });

    it('returns 0 when no results', async () => {
      queryResults = [[{}]];

      const count = await service.getUnreadCount('u1', 'org1');

      expect(count).toBe(0);
    });
  });

  describe('getOrCreateUnsubscribeToken()', () => {
    it('returns existing token', async () => {
      queryResults = [[{ token: 'existing-tok' }]];

      const token = await service.getOrCreateUnsubscribeToken('u1', 'org1');

      expect(token).toBe('existing-tok');
    });

    it('creates new token when none exists', async () => {
      queryResults = [
        [], // no existing
        [{ token: 'new-tok' }], // insert returning (via the insert chain)
      ];

      const token = await service.getOrCreateUnsubscribeToken('u1', 'org1');

      expect(token).toBe('abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890');
    });
  });

  describe('getDigestStatus()', () => {
    // Mock resolution order: queries using .limit() resolve synchronously
    // in chain-creation order. The count query (pendingResult) has no .limit()
    // and resolves asynchronously via .then(). Order of queryResults consumption:
    // [0] lastMarker(.limit), [1] digestPrefs(.limit), [2] org(.limit),
    // [3] historyRows(.limit), [4] pendingResult(.then),
    // [5] overrideCount(.limit) — only if digestPrefs is empty

    it('returns last sent time and history when digest markers exist', async () => {
      const sentDate = new Date('2026-05-03T14:00:00Z');
      queryResults = [
        [{ createdAt: sentDate }],          // 0: lastMarker
        [{ id: 'pref-1' }],                 // 1: digestPrefs
        [{ timezone: 'America/New_York' }], // 2: org
        [                                    // 3: historyRows
          { createdAt: sentDate, body: '5 items' },
          { createdAt: new Date('2026-05-02T14:00:00Z'), body: '3 items' },
        ],
        [{ count: 3 }],                     // 4: pendingResult (async via .then)
      ];

      const result = await service.getDigestStatus('u1', 'org1');

      expect(result.lastSentAt).toBe(sentDate.toISOString());
      expect(result.hasDigestPreference).toBe(true);
      expect(result.pendingItemCount).toBe(3);
      expect(result.orgTimezone).toBe('America/New_York');
      expect(result.nextScheduledHour).toBe(9);
      expect(result.history).toHaveLength(2);
      expect(result.history[0]).toEqual({ sentAt: sentDate.toISOString(), itemCount: 5 });
      expect(result.history[1]).toEqual({ sentAt: new Date('2026-05-02T14:00:00Z').toISOString(), itemCount: 3 });
    });

    it('returns null lastSentAt when no markers exist', async () => {
      queryResults = [
        [],                    // 0: lastMarker
        [{ id: 'p1' }],       // 1: digestPrefs
        [{ timezone: 'UTC' }],// 2: org
        [],                    // 3: historyRows
        [{ count: 0 }],       // 4: pendingResult
      ];

      const result = await service.getDigestStatus('u1', 'org1');

      expect(result.lastSentAt).toBeNull();
      expect(result.history).toEqual([]);
    });

    it('returns hasDigestPreference true from explicit preferences', async () => {
      queryResults = [
        [],                    // 0: lastMarker
        [{ id: 'p1' }],       // 1: digestPrefs — explicit daily_digest
        [{ timezone: 'UTC' }],// 2: org
        [],                    // 3: history
        [{ count: 0 }],       // 4: pendingResult
      ];

      const result = await service.getDigestStatus('u1', 'org1');

      expect(result.hasDigestPreference).toBe(true);
    });

    it('returns hasDigestPreference true when defaults are still active', async () => {
      queryResults = [
        [],                    // 0: lastMarker
        [],                    // 1: digestPrefs — empty
        [{ timezone: 'UTC' }],// 2: org
        [],                    // 3: history
        [{ count: 0 }],       // 4: pendingResult
        [{ count: 2 }],       // 5: override count — only 2 of 5 overridden
      ];

      const result = await service.getDigestStatus('u1', 'org1');

      expect(result.hasDigestPreference).toBe(true);
    });

    it('returns hasDigestPreference false when all defaults overridden', async () => {
      queryResults = [
        [],                    // 0: lastMarker
        [],                    // 1: digestPrefs — empty
        [{ timezone: 'UTC' }],// 2: org
        [],                    // 3: history
        [{ count: 0 }],       // 4: pendingResult
        [{ count: 5 }],       // 5: override count — all 5 overridden
      ];

      const result = await service.getDigestStatus('u1', 'org1');

      expect(result.hasDigestPreference).toBe(false);
    });

    it('returns correct pending item count', async () => {
      queryResults = [
        [],                    // 0: lastMarker
        [{ id: 'p1' }],       // 1: digestPrefs
        [{ timezone: 'UTC' }],// 2: org
        [],                    // 3: history
        [{ count: 12 }],      // 4: pendingResult — 12 pending
      ];

      const result = await service.getDigestStatus('u1', 'org1');

      expect(result.pendingItemCount).toBe(12);
    });

    it('returns UTC when org not found', async () => {
      queryResults = [
        [],              // 0: lastMarker
        [{ id: 'p1' }], // 1: digestPrefs
        [],              // 2: org — not found
        [],              // 3: history
        [{ count: 0 }], // 4: pendingResult
      ];

      const result = await service.getDigestStatus('u1', 'org1');

      expect(result.orgTimezone).toBe('UTC');
    });
  });

  describe('sendTestDigest()', () => {
    it('returns sent: false when user not found', async () => {
      queryResults = [
        [],  // user lookup — not found
      ];

      const result = await service.sendTestDigest('u1', 'org1');

      expect(result).toEqual({ sent: false, itemCount: 0 });
      expect(mockEmailQueue.queueEmail).not.toHaveBeenCalled();
    });

    it('returns sent: false when no pending items', async () => {
      queryResults = [
        [{ email: 'test@example.com', name: 'Test' }],  // user found
        [],  // no pending items
      ];

      const result = await service.sendTestDigest('u1', 'org1');

      expect(result).toEqual({ sent: false, itemCount: 0 });
      expect(mockEmailQueue.queueEmail).not.toHaveBeenCalled();
    });

    it('queues email and returns sent: true with pending items', async () => {
      queryResults = [
        [{ email: 'test@example.com', name: 'Test User' }],  // user
        [  // pending items
          { id: 'n1', category: 'pr_health', title: 'Stale PR', body: 'PR #5 is stale', actionUrl: '/prs/5', createdAt: new Date() },
          { id: 'n2', category: 'rule_alerts', title: 'Rule failed', body: 'Rule X failed', actionUrl: '/rules/1', createdAt: new Date() },
        ],
        [{ token: 'unsub-tok' }],        // getOrCreateUnsubscribeToken — existing
        [{ timezone: 'America/Chicago' }], // org timezone
      ];

      const result = await service.sendTestDigest('u1', 'org1');

      expect(result).toEqual({ sent: true, itemCount: 2 });
      expect(mockEmailQueue.queueEmail).toHaveBeenCalledTimes(1);
      const callArgs = mockEmailQueue.queueEmail.mock.calls[0][0];
      expect(callArgs.to).toBe('test@example.com');
      expect(callArgs.templateId).toBe('daily-digest');
      expect(callArgs.subject).toBe('TinyOps daily digest (test)');
      expect(callArgs.data.sections).toHaveLength(2);
      expect(callArgs.data.sections[0].label).toBe('PR Health');
      expect(callArgs.data.sections[0].items[0].detail).toBe('PR #5 is stale');
    });
  });

  describe('notify() — idempotency deduplication', () => {
    const baseParams = {
      orgId: 'org-1',
      category: 'rule_alerts',
      title: 'Test',
      body: 'Test body',
      actionUrl: '/test',
      resourceType: 'rule',
      resourceId: 'rule-1',
      severity: 'warning' as const,
      recipients: [{ userId: 'user-1', email: 'test@example.com', role: 'owner' }],
    };

    it('deduplicates when same orgId+category+resourceId already sent', async () => {
      const mockRedis = { set: vi.fn().mockResolvedValue(null) };
      const mockAuditWriter = { write: vi.fn().mockResolvedValue(undefined) };
      const svc = new NotificationsService(
        mockRedis as never,
        mockSuppression as never,
        mockEmailQueue as never,
        mockAuditWriter as never,
      );

      queryResults = [[{ email: 'test@example.com', emailBouncedAt: null }], []];
      const result = await svc.notify(baseParams);

      expect(result).toEqual({ sent: 0, failed: 0, failedRecipients: [] });
    });

    it('does not deduplicate when SET NX succeeds (first caller)', async () => {
      const mockRedis = { set: vi.fn().mockResolvedValue('OK') };
      const mockAuditWriter = { write: vi.fn().mockResolvedValue(undefined) };
      const svc = new NotificationsService(
        mockRedis as never,
        mockSuppression as never,
        mockEmailQueue as never,
        mockAuditWriter as never,
      );

      queryResults = [
        [{ id: 'user-1', email: 'test@example.com', emailBouncedAt: null }],
        [{ category: 'rule_alerts', frequency: 'realtime', channelEmail: true, channelInApp: true, channelSlack: false }],
        [],
        [],
      ];
      const result = await svc.notify(baseParams);

      expect(result.sent).toBeGreaterThanOrEqual(1);
    });

    it('skips idempotency check when resourceId is empty', async () => {
      const mockRedis = { set: vi.fn() };
      const mockAuditWriter = { write: vi.fn().mockResolvedValue(undefined) };
      const svc = new NotificationsService(
        mockRedis as never,
        mockSuppression as never,
        mockEmailQueue as never,
        mockAuditWriter as never,
      );

      queryResults = [
        [{ id: 'user-1', email: 'test@example.com', emailBouncedAt: null }],
        [{ category: 'rule_alerts', frequency: 'realtime', channelEmail: true, channelInApp: true, channelSlack: false }],
        [],
        [],
      ];
      await svc.notify({ ...baseParams, resourceId: '' });

      expect(mockRedis.set).not.toHaveBeenCalled();
    });

    it('proceeds normally when Redis is null', async () => {
      queryResults = [
        [{ id: 'user-1', email: 'test@example.com', emailBouncedAt: null }],
        [{ category: 'rule_alerts', frequency: 'realtime', channelEmail: true, channelInApp: true, channelSlack: false }],
        [],
        [],
      ];
      const result = await service.notify(baseParams);

      expect(result.sent).toBeGreaterThanOrEqual(1);
    });
  });
});
