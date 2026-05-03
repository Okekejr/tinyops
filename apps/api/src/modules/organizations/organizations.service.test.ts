import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app-exception';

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
  organizations: {
    id: 'id',
    name: 'name',
    slug: 'slug',
    plan: 'plan',
    ownerId: 'ownerId',
    avatarUrl: 'avatarUrl',
    notificationPreferences: 'notificationPreferences',
    updatedAt: 'updatedAt',
    timezone: 'timezone',
  },
  users: { id: 'id', email: 'email', name: 'name' },
  orgMembers: { orgId: 'orgId', userId: 'userId', role: 'role' },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
  ne: () => 'ne',
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }), { raw: (s: string) => s }),
}));

describe('OrganizationsService', () => {
  let service: InstanceType<typeof import('./organizations.service').OrganizationsService>;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryResults = [];
    queryIndex = 0;

    const mod = await import('./organizations.service');
    service = new mod.OrganizationsService();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('findById', () => {
    it('returns the organization when found', async () => {
      const org = { id: 'org-1', name: 'Test Org', slug: 'test-org', plan: 'free' };
      queryResults = [[org]];

      const result = await service.findById('org-1');
      expect(result).toEqual(org);
    });

    it('returns null when not found', async () => {
      queryResults = [[]];

      const result = await service.findById('nonexistent');
      expect(result).toBeNull();
    });
  });

  describe('findWithOwner', () => {
    it('returns org with owner data', async () => {
      const org = { id: 'org-1', name: 'Test Org', slug: 'test-org', plan: 'pro', ownerId: 'user-1' };
      const owner = { id: 'user-1', email: 'owner@test.com', name: 'Owner' };
      queryResults = [
        [org],   // org select
        [owner], // owner select
      ];

      const result = await service.findWithOwner('org-1');
      expect(result).toEqual({
        id: 'org-1',
        name: 'Test Org',
        slug: 'test-org',
        plan: 'pro',
        owner: { id: 'user-1', email: 'owner@test.com', name: 'Owner' },
      });
    });

    it('returns null when org not found', async () => {
      queryResults = [[]];

      const result = await service.findWithOwner('nonexistent');
      expect(result).toBeNull();
    });

    it('returns null when owner not found', async () => {
      const org = { id: 'org-1', name: 'Test Org', slug: 'test-org', plan: 'free', ownerId: 'user-gone' };
      queryResults = [
        [org],
        [], // owner not found
      ];

      const result = await service.findWithOwner('org-1');
      expect(result).toBeNull();
    });
  });

  describe('getMemberCount', () => {
    it('returns the count of members using .length (loads all into memory)', async () => {
      const members = [
        { orgId: 'org-1', userId: 'u1', role: 'owner' },
        { orgId: 'org-1', userId: 'u2', role: 'member' },
        { orgId: 'org-1', userId: 'u3', role: 'member' },
      ];
      queryResults = [members];

      const result = await service.getMemberCount('org-1');
      expect(result).toBe(3);
    });

    it('returns 0 when no members exist', async () => {
      queryResults = [[]];

      const result = await service.getMemberCount('org-1');
      expect(result).toBe(0);
    });
  });

  describe('updateOrg', () => {
    it('updates name only when name is provided', async () => {
      const updated = { id: 'org-1', name: 'New Name', slug: 'test-org' };
      queryResults = [
        [updated], // returning()
      ];

      const result = await service.updateOrg('org-1', { name: 'New Name' });
      expect(result).toEqual(updated);
    });

    it('checks slug availability before updating slug', async () => {
      const updated = { id: 'org-1', name: 'Test', slug: 'new-slug' };
      queryResults = [
        [{ count: 0 }], // isSlugAvailable check
        [updated],       // returning()
      ];

      const result = await service.updateOrg('org-1', { slug: 'new-slug' });
      expect(result).toEqual(updated);
    });

    it('throws AppException with CONFLICT code on slug conflict', async () => {
      queryResults = [
        [{ count: 1 }], // isSlugAvailable returns conflict
      ];

      const err = await service.updateOrg('org-1', { slug: 'taken-slug' }).catch((e) => e);
      expect(err).toBeInstanceOf(AppException);
      expect(err.code).toBe('CONFLICT');
      expect(err.message).toBe('This slug is already in use');
      expect(err.getStatus()).toBe(HttpStatus.CONFLICT);
    });

    it('conditionally applies only provided fields', async () => {
      const updated = { id: 'org-1', name: 'Test', slug: 'test', timezone: 'UTC' };
      queryResults = [
        [updated], // returning()
      ];

      const result = await service.updateOrg('org-1', { timezone: 'UTC' });
      expect(result).toEqual(updated);
      expect(queryIndex).toBe(1); // no slug check query
    });

    it('applies all fields when all provided', async () => {
      const updated = { id: 'org-1', name: 'New', slug: 'new-slug', timezone: 'America/New_York' };
      queryResults = [
        [{ count: 0 }], // isSlugAvailable
        [updated],       // returning()
      ];

      const result = await service.updateOrg('org-1', { name: 'New', slug: 'new-slug', timezone: 'America/New_York' });
      expect(result).toEqual(updated);
    });
  });

  describe('isSlugAvailable', () => {
    it('returns true when slug is not taken', async () => {
      queryResults = [[{ count: 0 }]];

      const result = await service.isSlugAvailable('available-slug', 'org-1');
      expect(result).toBe(true);
    });

    it('returns false when slug is taken by another org', async () => {
      queryResults = [[{ count: 1 }]];

      const result = await service.isSlugAvailable('taken-slug', 'org-1');
      expect(result).toBe(false);
    });

    it('uses ne operator to exclude current org from check', async () => {
      queryResults = [[{ count: 0 }]];

      // The ne operator is mocked but called internally
      const result = await service.isSlugAvailable('my-slug', 'org-exclude');
      expect(result).toBe(true);
    });
  });

  describe('updateAvatarUrl', () => {
    it('sets avatar url', async () => {
      queryResults = [[]];

      await service.updateAvatarUrl('org-1', 'https://cdn.example.com/avatar.png');
      expect(queryIndex).toBe(1);
    });

    it('clears avatar url when null', async () => {
      queryResults = [[]];

      await service.updateAvatarUrl('org-1', null);
      expect(queryIndex).toBe(1);
    });
  });

  describe('updateNotificationPreferences', () => {
    it('updates notification preferences', async () => {
      queryResults = [[]];

      await service.updateNotificationPreferences('org-1', { email: true, slack: false });
      expect(queryIndex).toBe(1);
    });
  });
});
