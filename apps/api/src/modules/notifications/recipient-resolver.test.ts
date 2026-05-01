import { describe, it, expect, vi, beforeEach } from 'vitest';
import { RecipientResolver } from './recipient-resolver';

vi.mock('../../common/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

let queryResults: unknown[] = [];
let queryIndex = 0;

vi.mock('@tinyops/db', () => {
  const createChain = () => {
    const chain: Record<string, unknown> = {};
    const methods = ['select', 'from', 'where', 'limit', 'innerJoin'];
    for (const m of methods) {
      chain[m] = vi.fn(() => {
        if (m === 'limit') {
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
    getDb: () => ({ select: () => createChain() }),
    organizations: { id: 'id', ownerId: 'owner_id' },
    orgMembers: { userId: 'user_id', orgId: 'org_id', role: 'role' },
    users: { id: 'id', email: 'email' },
  };
});

describe('RecipientResolver', () => {
  let resolver: RecipientResolver;

  beforeEach(() => {
    queryResults = [];
    queryIndex = 0;
    resolver = new RecipientResolver();
  });

  it('returns empty array when org not found', async () => {
    queryResults = [[]];

    const result = await resolver.resolve('missing-org', 'billing');

    expect(result).toEqual([]);
  });

  it('returns empty array when owner not found', async () => {
    queryResults = [
      [{ ownerId: 'owner-1' }],
      [],
    ];

    const result = await resolver.resolve('org-1', 'billing');

    expect(result).toEqual([]);
  });

  it('returns owner + admins for pr_health', async () => {
    queryResults = [
      [{ ownerId: 'owner-1' }],
      [{ email: 'owner@test.com' }],
      [{ userId: 'admin-1', email: 'admin@test.com' }],
    ];

    const result = await resolver.resolve('org-1', 'pr_health');

    expect(result).toHaveLength(2);
    expect(result[0]).toEqual(expect.objectContaining({ userId: 'owner-1', email: 'owner@test.com', role: 'owner', reason: 'org owner' }));
    expect(result[1]).toEqual(expect.objectContaining({ userId: 'admin-1', email: 'admin@test.com', role: 'admin', reason: 'org admin' }));
  });

  it('returns owner + admins for billing', async () => {
    queryResults = [
      [{ ownerId: 'owner-1' }],
      [{ email: 'owner@test.com' }],
      [{ userId: 'admin-1', email: 'admin@test.com' }],
    ];

    const result = await resolver.resolve('org-1', 'billing');

    expect(result).toHaveLength(2);
    expect(result[0]).toEqual(expect.objectContaining({ userId: 'owner-1', role: 'owner', reason: 'org owner' }));
    expect(result[1]).toEqual(expect.objectContaining({ userId: 'admin-1', role: 'admin', reason: 'org admin' }));
  });

  it('returns owner + admins for security, approvals, team_updates', async () => {
    for (const category of ['security', 'approvals', 'team_updates']) {
      queryIndex = 0;
      queryResults = [
        [{ ownerId: 'owner-1' }],
        [{ email: 'owner@test.com' }],
        [],
      ];

      const result = await resolver.resolve('org-1', category);

      expect(result).toHaveLength(1);
      expect(result[0].role).toBe('owner');
    }
  });

  it('returns owner + admins for cost_guard, deploy_safety, policy_violations', async () => {
    for (const category of ['cost_guard', 'deploy_safety', 'policy_violations']) {
      queryIndex = 0;
      queryResults = [
        [{ ownerId: 'owner-1' }],
        [{ email: 'owner@test.com' }],
        [{ userId: 'admin-1', email: 'admin@test.com' }],
      ];

      const result = await resolver.resolve('org-1', category);

      expect(result).toHaveLength(2);
    }
  });

  it('includes rule creator for rule_alerts when different from owner', async () => {
    queryResults = [
      [{ ownerId: 'owner-1' }],
      [{ email: 'owner@test.com' }],
      [{ email: 'creator@test.com' }],
      [],
    ];

    const result = await resolver.resolve('org-1', 'rule_alerts', {
      ruleCreatorId: 'creator-1',
    });

    expect(result).toHaveLength(2);
    expect(result[0].role).toBe('owner');
    expect(result[1]).toEqual(expect.objectContaining({ userId: 'creator-1', email: 'creator@test.com', role: 'member', reason: 'rule creator' }));
  });

  it('does not duplicate owner when ruleCreatorId equals ownerId', async () => {
    queryResults = [
      [{ ownerId: 'owner-1' }],
      [{ email: 'owner@test.com' }],
      [],
    ];

    const result = await resolver.resolve('org-1', 'rule_alerts', {
      ruleCreatorId: 'owner-1',
    });

    expect(result).toHaveLength(1);
    expect(result[0].userId).toBe('owner-1');
  });

  it('includes integrator for integration_issues when different from owner', async () => {
    queryResults = [
      [{ ownerId: 'owner-1' }],
      [{ email: 'owner@test.com' }],
      [{ email: 'integrator@test.com' }],
      [],
    ];

    const result = await resolver.resolve('org-1', 'integration_issues', {
      integratorId: 'integrator-1',
    });

    expect(result).toHaveLength(2);
    expect(result[1]).toEqual(expect.objectContaining({ userId: 'integrator-1', email: 'integrator@test.com', role: 'member', reason: 'integration owner' }));
  });

  it('returns owner only for unknown categories', async () => {
    queryResults = [
      [{ ownerId: 'owner-1' }],
      [{ email: 'owner@test.com' }],
    ];

    const result = await resolver.resolve('org-1', 'unknown_category');

    expect(result).toHaveLength(1);
    expect(result[0].role).toBe('owner');
  });

  it('excludes owner from admin results', async () => {
    queryResults = [
      [{ ownerId: 'owner-1' }],
      [{ email: 'owner@test.com' }],
      [
        { userId: 'owner-1', email: 'owner@test.com' },
        { userId: 'admin-1', email: 'admin@test.com' },
      ],
    ];

    const result = await resolver.resolve('org-1', 'billing');

    expect(result).toHaveLength(2);
    const adminRecipients = result.filter((r) => r.role === 'admin');
    expect(adminRecipients).toHaveLength(1);
    expect(adminRecipients[0].userId).toBe('admin-1');
  });
});
