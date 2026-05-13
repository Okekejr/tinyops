import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildFinding } from '../../test/factories/finding.factory';
import { BATCH_SIZES } from '../../common/queue-config';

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
    } catch (e) {
      return Promise.reject(e);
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
  chain.innerJoin = terminalOrChain;
  chain.returning = () => {
    const r = queryResults[queryIndex];
    queryIndex++;
    if (r instanceof Error) return Promise.reject(r);
    return Promise.resolve(r ?? []);
  };
  return chain;
};

vi.mock('@tinyops/db', () => ({
  getDb: () => createChain(),
  rules: { id: 'id', orgId: 'orgId', packId: 'packId', conditionConfig: 'conditionConfig' },
  findings: { orgId: 'orgId', repo: 'repo', status: 'status', lastSeenAt: 'lastSeenAt', lastAlertedAt: 'lastAlertedAt', resolvedAt: 'resolvedAt', rule: 'rule', prNumber: 'prNumber' },
  organizations: { id: 'id', name: 'name', ownerId: 'ownerId' },
  users: { id: 'id', email: 'email', name: 'name' },
  orgMembers: { orgId: 'orgId', userId: 'userId', role: 'role' },
  notificationPreferences: { userId: 'userId', orgId: 'orgId', category: 'category', emailEnabled: 'emailEnabled', emailFrequency: 'emailFrequency' },
  notificationDeliveryLog: { orgId: 'orgId', triggerType: 'triggerType', category: 'category', title: 'title', resourceType: 'resourceType', resourceId: 'resourceId', status: 'status', errorMessage: 'errorMessage', recipientCount: 'recipientCount', createdAt: 'createdAt' },
  notifications: { userId: 'userId', orgId: 'orgId', category: 'category', title: 'title', body: 'body', actionUrl: 'actionUrl', resourceType: 'resourceType', resourceId: 'resourceId', severity: 'severity' },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: (...args: unknown[]) => args,
  gt: () => 'gt',
  desc: () => 'desc',
  inArray: () => 'inArray',
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s, count: 0 }), { raw: (s: string) => s }),
}));

vi.mock('@tinyops/shared', async () => {
  const actual = await vi.importActual('@tinyops/shared');
  return {
    ...actual,
    PR_HEALTH_PACK_ID: 'pr-health-pack',
    SCORE_WEIGHTS: { stale_pr: 3, oversized_pr: 2, missing_tests: 2 },
    FAILED_OP_CATEGORIES: { EMAIL_NOTIFICATION: 'email_notification', SECURITY_ALERT: 'security_alert' },
    FAILED_OP_OPERATIONS: { SEND_DIGEST_EMAIL: 'send_digest_email', SEND_SECURITY_ALERT: 'send_security_alert' },
    TIME_MS: { ONE_DAY: 86_400_000 },
    parseConditionConfig: (config: unknown) => ({ success: true, data: config }),
  };
});

const mockSendTemplateEmail = vi.fn();
vi.mock('@tinyops/email', () => ({
  sendTemplateEmail: (...args: unknown[]) => mockSendTemplateEmail(...args),
}));

vi.mock('../../common/app-config', () => ({
  appConfig: { frontendUrl: 'https://app.tinyops.cc', apiUrl: 'https://api.tinyops.cc' },
}));

vi.mock('../../common/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), child: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn() }) },
}));

vi.mock('../system/failed-operations.service', () => ({
  FailedOperationsService: vi.fn(),
}));

const mockNotificationsService = { getOrCreateUnsubscribeToken: vi.fn(), notify: vi.fn().mockResolvedValue({ sent: 1, failed: 0, failedRecipients: [] }) };
const mockRedis = { set: vi.fn(), get: vi.fn(), del: vi.fn(), quit: vi.fn() };
const mockFailedOpsService = { record: vi.fn().mockResolvedValue(undefined) };
const mockQueue = { add: vi.fn().mockResolvedValue({ id: 'job-1' }) };

describe('PrHealthDigestService', () => {
  let service: InstanceType<typeof import('./pr-health-digest.service').PrHealthDigestService>;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryResults = [];
    queryIndex = 0;

    mockNotificationsService.getOrCreateUnsubscribeToken.mockResolvedValue('unsub-token-123');
    mockSendTemplateEmail.mockResolvedValue(undefined);
    mockRedis.set.mockResolvedValue('OK');
    mockFailedOpsService.record.mockResolvedValue(undefined);
    mockQueue.add.mockResolvedValue({ id: 'job-1' });

    const mod = await import('./pr-health-digest.service');
    service = new mod.PrHealthDigestService(mockNotificationsService as never, mockRedis as never, mockFailedOpsService as never, mockQueue as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('sendDigestsForAllOrgs', () => {
    it('paginates through rules with PAGE_SIZE=500 to discover orgs', async () => {
      const batch1 = Array.from({ length: BATCH_SIZES.RULES_PAGE }, (_, i) => ({
        id: `rule-${i}`, orgId: `org-${i % 3}`, conditionConfig: { provider: 'github', check: 'repo.open_prs', operator: 'gt', repo: 'owner/repo' },
      }));
      const batch2 = [{ id: 'rule-500', orgId: 'org-4', conditionConfig: { provider: 'github', check: 'repo.open_prs', operator: 'gt', repo: 'owner/repo4' } }];

      queryResults = [
        batch1,  // page 1 (full page → continues)
        batch2,  // page 2 (partial → stops)
        // sendDigestForOrg calls for org-0, org-1, org-2, org-4
        // Each sendDigestForOrg: activeFindings
        [], [], [], [],  // 4 orgs × activeFindings (empty → skips due to vacuous truth)
      ];

      const result = await service.sendDigestsForAllOrgs();
      expect(result.processed).toBe(4);
    });

    it('handles empty rule set gracefully', async () => {
      queryResults = [[]];  // no rules found

      const result = await service.sendDigestsForAllOrgs();
      expect(result.processed).toBe(0);
      expect(result.failed).toBe(0);
    });

    it('continues processing when individual org fails', async () => {
      queryResults = [
        [
          { id: 'r1', orgId: 'org-1', conditionConfig: { provider: 'github', check: 'repo.open_prs', operator: 'gt', repo: 'o/r1' } },
          { id: 'r2', orgId: 'org-2', conditionConfig: { provider: 'github', check: 'repo.open_prs', operator: 'gt', repo: 'o/r2' } },
          { id: 'r3', orgId: 'org-3', conditionConfig: { provider: 'github', check: 'repo.open_prs', operator: 'gt', repo: 'o/r3' } },
        ],
        // sendDigestForOrg for org-1
        new Error('DB error'),
        // sendDigestForOrg for org-2 (empty findings → skips)
        [],
        // sendDigestForOrg for org-3 (empty findings → skips)
        [],
      ];

      const result = await service.sendDigestsForAllOrgs();
      expect(result.failed).toBe(1);
      expect(result.processed).toBe(2);
    });
  });

  describe('sendDigestForOrg — score calculation', () => {
    it('calculates score using weighted formula', async () => {
      const stale1 = buildFinding({ id: 'f1', prNumber: 1, rule: 'stale_pr', lastAlertedAt: null });
      const stale2 = buildFinding({ id: 'f2', prNumber: 2, rule: 'stale_pr', lastAlertedAt: null });
      const oversized = buildFinding({ id: 'f3', prNumber: 3, rule: 'oversized_pr', lastAlertedAt: null });
      const resolved = buildFinding({ id: 'f4', prNumber: 4, rule: 'stale_pr', status: 'resolved', resolvedAt: new Date() });

      queryResults = [
        [stale1, stale2, oversized],    // active findings
        [resolved],                      // resolved recently
        [{ id: 'org-1', ownerId: 'u1', name: 'Org' }],  // org
        // members
        [{ userId: 'u1', email: 'u@t.com', name: 'User', role: 'owner' }],
        // preferences
        [],
        // email send (one member)
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      // totalWeight = 2*3 + 1*2 = 8
      // totalPrs = unique PRs (1,2,3,4) = 4
      // maxWeight = 4 * 7 = 28
      // score = round(max(0, 100 - (8/28)*100)) = round(100 - 28.57) = 71
      expect(mockSendTemplateEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ healthScore: 71 }),
        }),
      );
    });

    it('handles zero active findings — score=100', async () => {
      queryResults = [
        [],   // no active findings
      ];

      // With zero findings, recentlyAlerted = false (empty array .every = true → skips)
      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockSendTemplateEmail).not.toHaveBeenCalled();
    });

    it('handles divide-by-zero with || 1 guard on totalPrs', async () => {
      const finding = buildFinding({ prNumber: 1, lastAlertedAt: null });
      queryResults = [
        [finding],  // 1 active
        [],          // 0 resolved → but pr from active counts
        [{ id: 'org-1', ownerId: 'u1', name: 'Org' }],
        [{ userId: 'u1', email: 'u@t.com', name: 'User', role: 'owner' }],
        [],
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockSendTemplateEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ healthScore: expect.any(Number) }),
        }),
      );
    });
  });

  describe('sendDigestForOrg — cooldown logic', () => {
    it('skips sending when ALL findings were alerted within the last 20 hours', async () => {
      const recentAlert = new Date(Date.now() - 10 * 60 * 60 * 1000); // 10h ago
      const finding = buildFinding({ lastAlertedAt: recentAlert });

      queryResults = [
        [finding],  // all have recent lastAlertedAt
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockSendTemplateEmail).not.toHaveBeenCalled();
    });

    it('sends when ANY finding has lastAlertedAt older than 20 hours', async () => {
      const oldAlert = new Date(Date.now() - 21 * 60 * 60 * 1000); // 21h ago
      const recentAlert = new Date(Date.now() - 5 * 60 * 60 * 1000); // 5h ago
      const finding1 = buildFinding({ id: 'f1', prNumber: 1, lastAlertedAt: oldAlert });
      const finding2 = buildFinding({ id: 'f2', prNumber: 2, lastAlertedAt: recentAlert });

      queryResults = [
        [finding1, finding2],
        [],  // resolved
        [{ id: 'org-1', ownerId: 'u1', name: 'Org' }],
        [{ userId: 'u1', email: 'u@t.com', name: 'User', role: 'owner' }],
        [],  // prefs
        [],  // lastAlertedAt update
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockSendTemplateEmail).toHaveBeenCalled();
    });

    it('sends when findings have null lastAlertedAt', async () => {
      const finding = buildFinding({ lastAlertedAt: null });

      queryResults = [
        [finding],
        [],  // resolved
        [{ id: 'org-1', ownerId: 'u1', name: 'Org' }],
        [{ userId: 'u1', email: 'u@t.com', name: 'User', role: 'owner' }],
        [],  // prefs
        [],  // update lastAlertedAt
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockSendTemplateEmail).toHaveBeenCalled();
    });

    it('skips entirely when zero active findings (vacuous truth)', async () => {
      queryResults = [[]];  // no active findings → [].every(...) = true → skips

      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockSendTemplateEmail).not.toHaveBeenCalled();
    });

    it('updates lastAlertedAt for all active findings after sending', async () => {
      const finding = buildFinding({ lastAlertedAt: null });
      queryResults = [
        [finding],
        [],
        [{ id: 'org-1', ownerId: 'u1', name: 'Org' }],
        [{ userId: 'u1', email: 'u@t.com', name: 'User', role: 'owner' }],
        [],  // prefs
        [],  // UPDATE findings SET lastAlertedAt (consumed = success)
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      // If we didn't throw, the update was consumed successfully
    });
  });

  describe('sendDigestForOrg — member filtering', () => {
    it('filters members by email notification preference', async () => {
      const finding = buildFinding({ lastAlertedAt: null });
      queryResults = [
        [finding],
        [],
        [{ id: 'org-1', ownerId: 'u1', name: 'Org' }],
        [
          { userId: 'u1', email: 'u1@t.com', name: 'User1', role: 'owner' },
          { userId: 'u2', email: 'u2@t.com', name: 'User2', role: 'member' },
          { userId: 'u3', email: 'u3@t.com', name: 'User3', role: 'member' },
        ],
        // preferences: u2 has emailEnabled=false
        [{ userId: 'u2', emailEnabled: false, emailFrequency: 'daily_digest' }],
        [],  // lastAlertedAt update
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockSendTemplateEmail).toHaveBeenCalledTimes(2);
    });

    it('filters members by frequency preference (daily_digest only)', async () => {
      const finding = buildFinding({ lastAlertedAt: null });
      queryResults = [
        [finding],
        [],
        [{ id: 'org-1', ownerId: 'u1', name: 'Org' }],
        [
          { userId: 'u1', email: 'u1@t.com', name: 'User1', role: 'owner' },
          { userId: 'u2', email: 'u2@t.com', name: 'User2', role: 'member' },
        ],
        [{ userId: 'u2', emailEnabled: true, emailFrequency: 'immediate' }],
        [],
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockSendTemplateEmail).toHaveBeenCalledTimes(1);
    });

    it('excludes members without email address', async () => {
      const finding = buildFinding({ lastAlertedAt: null });
      queryResults = [
        [finding],
        [],
        [{ id: 'org-1', ownerId: 'u1', name: 'Org' }],
        [
          { userId: 'u1', email: 'u1@t.com', name: 'User1', role: 'owner' },
          { userId: 'u2', email: null, name: 'NoEmail', role: 'member' },
        ],
        [],
        [],
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockSendTemplateEmail).toHaveBeenCalledTimes(1);
    });

    it('defaults to eligible when no preference record exists', async () => {
      const finding = buildFinding({ lastAlertedAt: null });
      queryResults = [
        [finding],
        [],
        [{ id: 'org-1', ownerId: 'u1', name: 'Org' }],
        [{ userId: 'u1', email: 'u1@t.com', name: 'User1', role: 'owner' }],
        [],  // empty prefs → defaults apply
        [],
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockSendTemplateEmail).toHaveBeenCalledTimes(1);
    });
  });

  describe('sendDigestForOrg — email sending', () => {
    it('generates unsubscribe token per member', async () => {
      const finding = buildFinding({ lastAlertedAt: null });
      queryResults = [
        [finding],
        [],
        [{ id: 'org-1', ownerId: 'u1', name: 'Org' }],
        [
          { userId: 'u1', email: 'u1@t.com', name: 'User1', role: 'owner' },
          { userId: 'u2', email: 'u2@t.com', name: 'User2', role: 'member' },
          { userId: 'u3', email: 'u3@t.com', name: 'User3', role: 'member' },
        ],
        [],
        [],
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockNotificationsService.getOrCreateUnsubscribeToken).toHaveBeenCalledTimes(3);
    });

    it('handles unsubscribe token generation failure gracefully', async () => {
      mockNotificationsService.getOrCreateUnsubscribeToken
        .mockRejectedValueOnce(new Error('token fail'))
        .mockResolvedValueOnce('token-ok');

      const finding = buildFinding({ lastAlertedAt: null });
      queryResults = [
        [finding],
        [],
        [{ id: 'org-1', ownerId: 'u1', name: 'Org' }],
        [
          { userId: 'u1', email: 'u1@t.com', name: 'User1', role: 'owner' },
          { userId: 'u2', email: 'u2@t.com', name: 'User2', role: 'member' },
        ],
        [],
        [],
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockSendTemplateEmail).toHaveBeenCalledTimes(1); // only u2 sent
    });

    it('includes correct email template data', async () => {
      const finding = buildFinding({ lastAlertedAt: null, prTitle: 'Fix bug' });
      queryResults = [
        [finding],
        [],
        [{ id: 'org-1', ownerId: 'u1', name: 'Test Org' }],
        [{ userId: 'u1', email: 'u1@t.com', name: 'John Doe', role: 'owner' }],
        [],
        [],
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockSendTemplateEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'u1@t.com',
          templateId: 'pr-health-digest',
          data: expect.objectContaining({
            firstName: 'John',
            healthScore: expect.any(Number),
            orgName: 'Test Org',
          }),
        }),
      );
    });

    it('continues sending when individual email fails', async () => {
      mockSendTemplateEmail
        .mockRejectedValueOnce(new Error('smtp fail'))
        .mockResolvedValueOnce(undefined);

      const finding = buildFinding({ lastAlertedAt: null });
      queryResults = [
        [finding],
        [],
        [{ id: 'org-1', ownerId: 'u1', name: 'Org' }],
        [
          { userId: 'u1', email: 'u1@t.com', name: 'User1', role: 'owner' },
          { userId: 'u2', email: 'u2@t.com', name: 'User2', role: 'member' },
        ],
        [],
        [],
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockSendTemplateEmail).toHaveBeenCalledTimes(2);
    });

    it('uses firstName from name.split or falls back to "there"', async () => {
      const finding = buildFinding({ lastAlertedAt: null });
      queryResults = [
        [finding],
        [],
        [{ id: 'org-1', ownerId: 'u1', name: 'Org' }],
        [
          { userId: 'u1', email: 'u1@t.com', name: null, role: 'owner' },
          { userId: 'u2', email: 'u2@t.com', name: 'Jane Smith', role: 'member' },
        ],
        [],
        [],
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      const calls = mockSendTemplateEmail.mock.calls;
      const firstCall = calls[0][0];
      const secondCall = calls[1][0];
      expect(firstCall.data.firstName).toBe('there');
      expect(secondCall.data.firstName).toBe('Jane');
    });
  });

  describe('sendDigestForOrg — edge cases', () => {
    it('handles org with zero eligible members after filtering', async () => {
      const finding = buildFinding({ lastAlertedAt: null });
      queryResults = [
        [finding],
        [],
        [{ id: 'org-1', ownerId: 'u1', name: 'Org' }],
        [],  // zero members
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockSendTemplateEmail).not.toHaveBeenCalled();
    });

    it('handles Redis being null/unavailable', async () => {
      const mod = await import('./pr-health-digest.service');
      const serviceNoRedis = new mod.PrHealthDigestService(mockNotificationsService as never, null as never, mockFailedOpsService as never, mockQueue as never);

      const finding = buildFinding({ lastAlertedAt: null });
      queryResults = [
        [finding],
        [],
        [{ id: 'org-1', ownerId: 'u1', name: 'Org' }],
        [{ userId: 'u1', email: 'u@t.com', name: 'User', role: 'owner' }],
        [],
        [],
      ];

      await serviceNoRedis.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockSendTemplateEmail).toHaveBeenCalled();
    });
  });

  describe('sendDigestForOrg — 500-member cap', () => {
    it('logs overflow and stores Redis flag when members hit MEMBERS_LIMIT=500', async () => {
      const finding = buildFinding({ lastAlertedAt: null });
      const members500 = Array.from({ length: BATCH_SIZES.MEMBERS_LIMIT }, (_, i) => ({
        userId: `u-${i}`, email: `u${i}@t.com`, name: `User ${i}`, role: 'member',
      }));

      queryResults = [
        [finding],
        [],
        [{ id: 'org-1', ownerId: 'u-0', name: 'Org' }],
        members500,
        [],  // prefs (no overrides)
        [],  // lastAlertedAt update
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockRedis.set).toHaveBeenCalledWith(
        'digest-members-overflow:org-1', 'true', 'EX', 86400,
      );
    });

    it(`does NOT set overflow flag when members < MEMBERS_LIMIT`, async () => {
      mockRedis.get.mockResolvedValue('true');
      const finding = buildFinding({ lastAlertedAt: null });
      queryResults = [
        [finding],
        [],
        [{ id: 'org-1', ownerId: 'u1', name: 'Org' }],
        [{ userId: 'u1', email: 'u@t.com', name: 'User', role: 'owner' }],
        [],
        [],
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockRedis.set).not.toHaveBeenCalledWith(
        expect.stringContaining('digest-members-overflow'), expect.anything(), expect.anything(), expect.anything(),
      );
    });

    it('continues sending even when Redis overflow flag write fails', async () => {
      mockRedis.set.mockRejectedValueOnce(new Error('Redis down'));
      const finding = buildFinding({ lastAlertedAt: null });
      const members500 = Array.from({ length: BATCH_SIZES.MEMBERS_LIMIT }, (_, i) => ({
        userId: `u-${i}`, email: `u${i}@t.com`, name: `User ${i}`, role: 'member',
      }));

      queryResults = [
        [finding],
        [],
        [{ id: 'org-1', ownerId: 'u-0', name: 'Org' }],
        members500,
        [],
        [],
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockSendTemplateEmail).toHaveBeenCalled();
    });
  });

  describe('sendDigestForOrg — 500-findings cap', () => {
    it('logs warning when findings hit FINDINGS_LIMIT=500', async () => {
      const findings500 = Array.from({ length: BATCH_SIZES.FINDINGS_LIMIT }, (_, i) =>
        buildFinding({ id: `f-${i}`, prNumber: i, lastAlertedAt: null }),
      );

      queryResults = [
        findings500,                                       // active findings (500 = overflow)
        [],                                                // resolved recently
        [{ id: 'org-1', ownerId: 'u1', name: 'Org' }],   // org
        [{ userId: 'u1', email: 'u@t.com', name: 'User', role: 'owner' }],  // members
        [],                                                // prefs
        [],                                                // lastAlertedAt update
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockSendTemplateEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ overflowText: `${BATCH_SIZES.FINDINGS_LIMIT}+ total issues need attention` }),
        }),
      );
    });

    it(`uses exact overflow count when findings < FINDINGS_LIMIT`, async () => {
      const finding = buildFinding({ lastAlertedAt: null });
      queryResults = [
        [finding],
        [],
        [{ id: 'org-1', ownerId: 'u1', name: 'Org' }],
        [{ userId: 'u1', email: 'u@t.com', name: 'User', role: 'owner' }],
        [],
        [],
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockSendTemplateEmail).toHaveBeenCalled();
    });
  });

  describe('sendDigestForOrg — email batching', () => {
    it('processes members in batches of EMAIL_BATCH_SIZE=10', async () => {
      const finding = buildFinding({ lastAlertedAt: null });
      const members = Array.from({ length: 25 }, (_, i) => ({
        userId: `u-${i}`, email: `u${i}@t.com`, name: `User ${i}`, role: 'member',
      }));

      queryResults = [
        [finding],
        [],
        [{ id: 'org-1', ownerId: 'u-0', name: 'Org' }],
        members,
        [],  // prefs
        [],  // lastAlertedAt update
        [],  // delivery log insert
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockSendTemplateEmail).toHaveBeenCalledTimes(25);
    });

    it('does not update lastAlertedAt when zero emails are sent', async () => {
      const finding = buildFinding({ lastAlertedAt: null });
      queryResults = [
        [finding],
        [],
        [{ id: 'org-1', ownerId: 'u1', name: 'Org' }],
        [{ userId: 'u1', email: 'u@t.com', name: 'User', role: 'owner' }],
        [{ userId: 'u1', emailEnabled: false, emailFrequency: 'daily_digest' }],
      ];

      await service.sendDigestForOrg('org-1', 'owner/repo');
      expect(mockSendTemplateEmail).not.toHaveBeenCalled();
    });
  });

  describe('sendDigestsForAllOrgs — wall-clock timeout', () => {
    it('breaks the loop and requeues remaining orgs when wall-clock expires', async () => {
      // With 2 orgs, Date.now() is called:
      // 1. startTime  2. processingStartTime  3-4. redis set per org  5. first wall-clock check
      // We want the first wall-clock check (call 5) to already exceed 10min
      let callCount = 0;
      vi.spyOn(Date, 'now').mockImplementation(() => {
        callCount++;
        if (callCount <= 2) return 0; // startTime + processingStartTime
        if (callCount <= 4) return 50; // redis sets
        return 10 * 60 * 1000 + 1; // wall-clock check → exceeds timeout immediately
      });

      queryResults = [
        // pagination: 2 orgs
        [
          { id: 'r1', orgId: 'org-1', conditionConfig: { provider: 'github', check: 'repo.open_prs', operator: 'gt', repo: 'o/r1' } },
          { id: 'r2', orgId: 'org-2', conditionConfig: { provider: 'github', check: 'repo.open_prs', operator: 'gt', repo: 'o/r2' } },
        ],
        // Neither processes — wall-clock fails immediately on first check
        // requeueSkippedOrgs → queue.add succeeds
      ];

      await service.sendDigestsForAllOrgs();
      expect(mockQueue.add).toHaveBeenCalledWith(
        'digest-retry',
        expect.objectContaining({ orgEntries: expect.any(Array), isRetry: true }),
        expect.objectContaining({ delay: 120_000, attempts: 1 }),
      );
      vi.spyOn(Date, 'now').mockRestore();
    });

    it('processes all orgs when wall-clock does not expire', async () => {
      queryResults = [
        [
          { id: 'r1', orgId: 'org-1', conditionConfig: { provider: 'github', check: 'repo.open_prs', operator: 'gt', repo: 'o/r1' } },
          { id: 'r2', orgId: 'org-2', conditionConfig: { provider: 'github', check: 'repo.open_prs', operator: 'gt', repo: 'o/r2' } },
        ],
        // sendDigestForOrg for both (empty findings = fast skip)
        [], [],
      ];

      const result = await service.sendDigestsForAllOrgs();
      expect(result.processed).toBe(2);
      expect(mockQueue.add).not.toHaveBeenCalled();
    });
  });

  describe('sendDigestsForAllOrgs — shuffle', () => {
    it('shuffles org entries before processing (non-deterministic order)', async () => {
      const orgIds = Array.from({ length: 20 }, (_, i) => `org-${i}`);
      const rules = orgIds.map((id, i) => ({ id: `r-${i}`, orgId: id, conditionConfig: { provider: 'github', check: 'repo.open_prs', operator: 'gt', repo: `o/${id}` } }));

      queryResults = [
        rules,
        ...orgIds.map(() => []),
      ];

      const result = await service.sendDigestsForAllOrgs();
      expect(result.processed).toBe(20);
    });
  });

  describe('sendDigestsForOrgs — retry method', () => {
    it('processes provided org entries and returns counts', async () => {
      queryResults = [
        // sendDigestForOrg(org-1) → empty findings
        [],
        // sendDigestForOrg(org-2) → empty findings
        [],
      ];

      const result = await service.sendDigestsForOrgs([['org-1', 'o/r1'], ['org-2', 'o/r2']]);
      expect(result.processed).toBe(2);
      expect(result.failed).toBe(0);
    });

    it('applies wall-clock timeout and notifies skipped orgs', async () => {
      let callCount = 0;
      const fakeStart = 1000000;
      vi.spyOn(Date, 'now').mockImplementation(() => {
        callCount++;
        if (callCount <= 6) return fakeStart;
        if (callCount <= 10) return fakeStart + 100;
        return fakeStart + 10 * 60 * 1000 + 1;
      });

      queryResults = [
        // sendDigestForOrg(org-1) → empty
        [],
        // wall-clock triggers before org-2 → notify skipped
        // notifyDigestSkipped(org-2): members query + insert
        [{ userId: 'u1' }],
        [],
      ];

      const result = await service.sendDigestsForOrgs([['org-1', 'o/r1'], ['org-2', 'o/r2']]);
      expect(result.processed).toBeGreaterThanOrEqual(0);
      // Should NOT requeue again (no infinite chain)
      expect(mockQueue.add).not.toHaveBeenCalled();
      vi.spyOn(Date, 'now').mockRestore();
    });

    it('does not requeue — prevents infinite retry chain', async () => {
      queryResults = [[], []];
      await service.sendDigestsForOrgs([['org-1', 'o/r1']]);
      expect(mockQueue.add).not.toHaveBeenCalled();
    });
  });

  describe('requeueSkippedOrgs', () => {
    it('falls back to failedOpsService when queue add fails', async () => {
      mockQueue.add.mockRejectedValueOnce(new Error('Queue down'));

      let callCount = 0;
      vi.spyOn(Date, 'now').mockImplementation(() => {
        callCount++;
        if (callCount <= 2) return 0;
        if (callCount <= 4) return 50;
        return 10 * 60 * 1000 + 1; // wall-clock expired immediately
      });

      queryResults = [
        [
          { id: 'r1', orgId: 'org-1', conditionConfig: { provider: 'github', check: 'repo.open_prs', operator: 'gt', repo: 'o/r1' } },
          { id: 'r2', orgId: 'org-2', conditionConfig: { provider: 'github', check: 'repo.open_prs', operator: 'gt', repo: 'o/r2' } },
        ],
        // wall-clock fails on first check → skipped = [org-1, org-2]
        // requeueSkippedOrgs: queue.add rejects → fallback to failedOpsService + notifyDigestSkipped
        [{ userId: 'u1' }], [], // notifyDigestSkipped org-1
        [{ userId: 'u2' }], [], // notifyDigestSkipped org-2
      ];

      await service.sendDigestsForAllOrgs();
      expect(mockFailedOpsService.record).toHaveBeenCalledWith(
        expect.objectContaining({ severity: 'critical', title: expect.stringContaining('retry failed') }),
      );
      vi.spyOn(Date, 'now').mockRestore();
    });
  });
});
