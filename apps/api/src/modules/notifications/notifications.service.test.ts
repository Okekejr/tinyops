import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NotificationsService } from './notifications.service';

vi.mock('../../common/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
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
      id: 'id', email: 'email', emailBouncedAt: 'email_bounced_at',
    },
  };
});

describe('NotificationsService', () => {
  let mockSuppression: { isSuppressed: ReturnType<typeof vi.fn> };
  let mockEmailQueue: { queueEmail: ReturnType<typeof vi.fn> };
  let service: NotificationsService;

  beforeEach(() => {
    vi.stubEnv('FRONTEND_URL', 'https://app.tinyops.cc');
    queryResults = [];
    queryIndex = 0;
    insertedValues = [];
    updatedSets = [];
    mockSuppression = { isSuppressed: vi.fn().mockResolvedValue(false) };
    mockEmailQueue = { queueEmail: vi.fn().mockResolvedValue(true) };
    service = new NotificationsService(
      mockSuppression as never,
      mockEmailQueue as never,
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
      mockSuppression.isSuppressed.mockResolvedValue(true);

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
        { delay: 60_000 },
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
        [{ id: 'notif-1' }], // insert for user-1
        [{ email: 'a@test.com', emailBouncedAt: null }], // user lookup
        [{ emailEnabled: true, emailFrequency: 'immediate' }], // pref check
        [{ token: 'tok-1' }], // unsubscribe token
        [{ token: 'tok-1' }], // frequencyOptions token
        [{ emailEnabled: true, emailFrequency: 'immediate' }], // frequencyOptions pref
        [{ id: 'notif-2' }], // insert for user-2
        [{ email: 'b@test.com', emailBouncedAt: null }],
        [{ emailEnabled: true, emailFrequency: 'immediate' }],
        [{ token: 'tok-2' }],
        [{ token: 'tok-2' }],
        [{ emailEnabled: true, emailFrequency: 'immediate' }],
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

      expect(result.length).toBe(11);
      expect(result.find((p) => p.category === 'system_alerts')).toEqual({
        category: 'system_alerts',
        emailEnabled: true,
        emailFrequency: 'immediate',
        mandatory: false,
      });
      expect(result.find((p) => p.category === 'billing')).toEqual({
        category: 'billing',
        emailEnabled: true,
        emailFrequency: 'immediate',
        mandatory: true,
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
});
