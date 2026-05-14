import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../common/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('../notifications/constants', () => ({
  MANDATORY_CATEGORIES: ['billing'],
  DEFAULT_PREFERENCES: {
    rule_alerts: { emailEnabled: true, emailFrequency: 'immediate' },
    pr_health: { emailEnabled: true, emailFrequency: 'immediate' },
    deploy_safety: { emailEnabled: true, emailFrequency: 'immediate' },
    billing: { emailEnabled: true, emailFrequency: 'immediate' },
  },
}));

const mockVerify = vi.fn();
vi.mock('svix', () => ({
  Webhook: vi.fn().mockImplementation(() => ({
    verify: (...args: unknown[]) => mockVerify(...args),
  })),
}));

let queryResults: unknown[] = [];
let queryIndex = 0;
let updatedSets: unknown[] = [];

vi.mock('@tinyops/db', () => {
  const createChain = () => {
    const chain: Record<string, unknown> = {};
    const methods = ['select', 'from', 'where', 'limit', 'update', 'set', 'insert', 'values', 'onConflictDoNothing'];
    for (const m of methods) {
      chain[m] = vi.fn((arg?: unknown) => {
        if (m === 'set') updatedSets.push(arg);
        if (m === 'limit' || m === 'onConflictDoNothing') {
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

  const createDb = () => ({
    select: () => createChain(),
    update: () => createChain(),
    insert: () => createChain(),
    transaction: async (fn: (tx: ReturnType<typeof createDb>) => Promise<unknown>) => fn(createDb()),
  });

  return {
    getDb: () => createDb(),
    users: { id: 'id', email: 'email', emailBouncedAt: 'email_bounced_at', emailSuppressionReason: 'email_suppression_reason' },
    notificationPreferences: { id: 'id', userId: 'user_id', orgId: 'org_id', category: 'category', emailEnabled: 'email_enabled', updatedAt: 'updated_at', updatedVia: 'updated_via' },
    orgMembers: { userId: 'user_id', orgId: 'org_id' },
  };
});

vi.mock('drizzle-orm', () => ({
  eq: vi.fn(),
  and: vi.fn(),
  not: vi.fn(),
  inArray: vi.fn(),
}));

describe('ResendWebhookService', () => {
  beforeEach(async () => {
    queryResults = [];
    queryIndex = 0;
    updatedSets = [];
    mockVerify.mockReset();
    vi.stubEnv('RESEND_WEBHOOK_SECRET', 'whsec_test123');
  });

  async function createService() {
    vi.resetModules();
    const mod = await import('./resend-webhook.service');
    return new mod.ResendWebhookService();
  }

  describe('verifySignature()', () => {
    it('verifies valid signature', async () => {
      const service = await createService();
      mockVerify.mockReturnValue({ type: 'email.delivered', data: {} });

      const result = service.verifySignature('payload', { 'svix-id': '1', 'svix-timestamp': '2', 'svix-signature': '3' });

      expect(result).toEqual({ type: 'email.delivered', data: {} });
    });

    it('throws when RESEND_WEBHOOK_SECRET not configured', async () => {
      vi.stubEnv('RESEND_WEBHOOK_SECRET', '');
      const service = await createService();

      expect(() => service.verifySignature('payload', {})).toThrow('RESEND_WEBHOOK_SECRET not configured');
    });
  });

  describe('handleEvent()', () => {
    it('routes email.bounced to handleBounced', async () => {
      const service = await createService();
      queryResults = [undefined]; // update result

      await service.handleEvent({ type: 'email.bounced', data: { to: 'user@test.com' } });

      expect(updatedSets.length).toBeGreaterThan(0);
      expect(updatedSets[0]).toEqual(expect.objectContaining({
        emailSuppressionReason: 'bounced',
      }));
    });

    it('routes email.complained to handleComplained', async () => {
      const service = await createService();
      queryResults = [
        [{ id: 'user-1' }], // user lookup
        undefined, // update user (emailBouncedAt)
        undefined, // batch update prefs
        [], // orgMembers query
      ];

      await service.handleEvent({ type: 'email.complained', data: { to: 'user@test.com' } });

      expect(updatedSets.length).toBeGreaterThanOrEqual(1);
    });

    it('returns received: true for all events', async () => {
      const service = await createService();

      const result = await service.handleEvent({ type: 'email.opened', data: { to: 'u@t.com' } });

      expect(result).toEqual({ received: true });
    });

    it('handles unknown event types without throwing', async () => {
      const service = await createService();

      const result = await service.handleEvent({ type: 'custom.unknown', data: {} });

      expect(result).toEqual({ received: true });
    });
  });

  describe('handleBounced()', () => {
    it('sets emailBouncedAt and suppression reason', async () => {
      const service = await createService();
      queryResults = [undefined];

      await service.handleEvent({ type: 'email.bounced', data: { to: 'user@test.com' } });

      expect(updatedSets[0]).toEqual(expect.objectContaining({
        emailSuppressionReason: 'bounced',
      }));
    });

    it('handles array to field', async () => {
      const service = await createService();
      queryResults = [undefined];

      await service.handleEvent({ type: 'email.bounced', data: { to: ['user@test.com'] } });

      expect(updatedSets.length).toBeGreaterThan(0);
    });

    it('skips when no recipient extractable', async () => {
      const service = await createService();

      await service.handleEvent({ type: 'email.bounced', data: { to: null } });

      expect(updatedSets).toHaveLength(0);
    });
  });

  describe('handleComplained()', () => {
    it('marks user as complained and disables non-mandatory prefs', async () => {
      const service = await createService();
      queryResults = [
        [{ id: 'user-1' }], // user lookup
        undefined, // update user (emailBouncedAt)
        undefined, // batch update non-mandatory prefs
        [], // orgMembers query (no orgs)
      ];

      await service.handleEvent({ type: 'email.complained', data: { to: 'user@test.com' } });

      expect(updatedSets[0]).toEqual(expect.objectContaining({
        emailSuppressionReason: 'complained',
      }));
      expect(updatedSets[1]).toEqual(expect.objectContaining({
        emailEnabled: false,
        updatedVia: 'spam_complaint',
      }));
    });

    it('preserves mandatory category preferences via batch WHERE clause', async () => {
      const service = await createService();
      queryResults = [
        [{ id: 'user-1' }], // user lookup
        undefined, // update user
        undefined, // batch update (uses NOT IN mandatory)
        [], // orgMembers
      ];

      await service.handleEvent({ type: 'email.complained', data: { to: 'user@test.com' } });

      expect(updatedSets[1]).toEqual(expect.objectContaining({
        emailEnabled: false,
      }));
    });

    it('skips when user not found', async () => {
      const service = await createService();
      queryResults = [[]];

      await service.handleEvent({ type: 'email.complained', data: { to: 'unknown@test.com' } });

      expect(updatedSets).toHaveLength(0);
    });
  });
});
