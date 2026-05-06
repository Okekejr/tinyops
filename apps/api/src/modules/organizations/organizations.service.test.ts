import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app-exception';

let queryResults: unknown[] = [];
let queryIndex = 0;
let transactionFn: ((tx: Record<string, unknown>) => Promise<unknown>) | null = null;
let transactionShouldFail = false;
let transactionFailOnCall = 0; // 0 = never fail, N = fail on Nth call
let transactionCallCount = 0;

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
  chain.transaction = async (fn: (tx: Record<string, unknown>) => Promise<unknown>) => {
    transactionFn = fn;
    transactionCallCount++;
    if (transactionShouldFail) {
      throw new Error('Transaction failed');
    }
    if (transactionFailOnCall > 0 && transactionCallCount >= transactionFailOnCall) {
      throw new Error('DB connection lost');
    }
    return fn(chain);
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
    deletionStatus: 'deletionStatus',
    deletionRequestedAt: 'deletionRequestedAt',
    deletionScheduledFor: 'deletionScheduledFor',
    deletionRequestedBy: 'deletionRequestedBy',
    deletionReason: 'deletionReason',
    deletionReasonDetail: 'deletionReasonDetail',
  },
  users: { id: 'id', email: 'email', name: 'name' },
  orgMembers: { orgId: 'orgId', userId: 'userId', role: 'role' },
  rules: { orgId: 'orgId' },
  executions: { orgId: 'orgId' },
  integrations: { orgId: 'orgId' },
  policies: { orgId: 'orgId' },
  deletionRequests: { entityId: 'entityId', entityType: 'entityType', status: 'status' },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
  ne: () => 'ne',
  count: () => 'count',
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }), { raw: (s: string) => s }),
}));

vi.mock('../../common/app-config', () => ({
  appConfig: { frontendUrl: 'https://app.tinyops.cc' },
}));

vi.mock('../../common/logger', () => ({
  logger: { child: () => ({ info: vi.fn(), error: vi.fn(), fatal: vi.fn(), warn: vi.fn() }) },
}));

const mockBillingService = {
  cancelSubscription: vi.fn(),
};
const mockEmailQueue = {
  queueEmailBulk: vi.fn(),
};
const mockNotificationsService = {
  notify: vi.fn(),
};
const mockAuditWriter = {
  write: vi.fn(),
};

describe('OrganizationsService', () => {
  let service: InstanceType<typeof import('./organizations.service').OrganizationsService>;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryResults = [];
    queryIndex = 0;
    transactionFn = null;
    transactionShouldFail = false;
    transactionFailOnCall = 0;
    transactionCallCount = 0;

    mockBillingService.cancelSubscription.mockResolvedValue(undefined);
    mockEmailQueue.queueEmailBulk.mockResolvedValue(undefined);
    mockNotificationsService.notify.mockResolvedValue({ sent: 1, failed: 0, failedRecipients: [] });
    mockAuditWriter.write.mockResolvedValue(undefined);

    const mod = await import('./organizations.service');
    service = new mod.OrganizationsService(
      mockBillingService as never,
      mockEmailQueue as never,
      mockNotificationsService as never,
      mockAuditWriter as never,
    );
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
    it('returns the count from SQL COUNT aggregation', async () => {
      queryResults = [[{ value: 3 }]];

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

  describe('getOrgStats', () => {
    it('returns all counts correctly', async () => {
      queryResults = [
        [{ value: 5 }],  // rules
        [{ value: 20 }], // executions
        [{ value: 3 }],  // integrations
        [{ value: 4 }],  // members
        [{ value: 2 }],  // policies
      ];

      const result = await service.getOrgStats('org-1');
      expect(result).toEqual({
        ruleCount: 5,
        executionCount: 20,
        integrationCount: 3,
        teamMemberCount: 4,
        policyCount: 2,
      });
    });
  });

  describe('getDeletionStatus', () => {
    it('returns status for pending org', async () => {
      const now = new Date();
      const scheduledFor = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
      queryResults = [[{
        deletionStatus: 'pending_deletion',
        deletionRequestedAt: now,
        deletionScheduledFor: scheduledFor,
        deletionRequestedBy: 'user-1',
      }]];

      const result = await service.getDeletionStatus('org-1');
      expect(result.isPendingDeletion).toBe(true);
      expect(result.scheduledAt).toBe(now.toISOString());
      expect(result.deletesAt).toBe(scheduledFor.toISOString());
      expect(result.initiatedBy).toBe('user-1');
    });

    it('returns non-pending status for active org', async () => {
      queryResults = [[{
        deletionStatus: 'active',
        deletionRequestedAt: null,
        deletionScheduledFor: null,
        deletionRequestedBy: null,
      }]];

      const result = await service.getDeletionStatus('org-1');
      expect(result.isPendingDeletion).toBe(false);
      expect(result.scheduledAt).toBeNull();
      expect(result.deletesAt).toBeNull();
    });
  });

  describe('initiateOrgDeletion', () => {
    const activeOrg = {
      id: 'org-1', name: 'Test Org', slug: 'test-org', plan: 'pro',
      ownerId: 'user-1', deletionStatus: 'active',
    };

    it('happy path: DB transaction commits, Stripe cancels, notification sent, audit logged', async () => {
      queryResults = [
        [activeOrg],     // findById
        [],              // tx: update org status
        [],              // tx: insert deletion request
        // Stripe cancelSubscription mocked
        [{ userId: 'user-1', email: 'owner@test.com', name: 'Owner' }], // member query
        [{ name: 'Owner', email: 'owner@test.com' }], // owner query
      ];

      const result = await service.initiateOrgDeletion('org-1', 'user-1', { slug: 'too-expensive' });

      expect(result.deletesAt).toBeDefined();
      expect(mockBillingService.cancelSubscription).toHaveBeenCalledWith('org-1');
      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({ category: 'org_lifecycle', severity: 'danger' }),
      );
      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'org.deletion_initiated', orgId: 'org-1' }),
      );
    });

    it('throws 404 when org not found', async () => {
      queryResults = [[]];

      const err = await service.initiateOrgDeletion('org-missing', 'user-1').catch((e) => e);
      expect(err).toBeInstanceOf(AppException);
      expect(err.code).toBe('NOT_FOUND');
      expect(err.getStatus()).toBe(HttpStatus.NOT_FOUND);
    });

    it('throws 409 when org already pending deletion', async () => {
      queryResults = [[{ ...activeOrg, deletionStatus: 'pending_deletion' }]];

      const err = await service.initiateOrgDeletion('org-1', 'user-1').catch((e) => e);
      expect(err).toBeInstanceOf(AppException);
      expect(err.code).toBe('CONFLICT');
      expect(err.getStatus()).toBe(HttpStatus.CONFLICT);
    });

    it('Stripe failure: reverts DB transaction, returns user-friendly error', async () => {
      mockBillingService.cancelSubscription.mockRejectedValueOnce(new Error('Stripe timeout'));
      queryResults = [
        [activeOrg],     // findById
        [],              // tx: update org status
        [],              // tx: insert deletion request
        // Stripe fails
        [],              // revert tx: update org back to active
        [],              // revert tx: delete deletion request
      ];

      const err = await service.initiateOrgDeletion('org-1', 'user-1').catch((e) => e);
      expect(err).toBeInstanceOf(AppException);
      expect(err.code).toBe('SERVICE_UNAVAILABLE');
      expect(err.getStatus()).toBe(HttpStatus.BAD_GATEWAY);
      expect(err.message).toContain('has NOT been deleted');
    });

    it('double failure (Stripe + revert): logs fatal, returns 24h resolution message', async () => {
      mockBillingService.cancelSubscription.mockRejectedValueOnce(new Error('Stripe timeout'));
      transactionFailOnCall = 2; // Second transaction (revert) fails
      queryResults = [
        [activeOrg],     // findById
        [],              // tx1: update org status
        [],              // tx1: insert deletion request
      ];

      const err = await service.initiateOrgDeletion('org-1', 'user-1').catch((e) => e);
      expect(err).toBeInstanceOf(AppException);
      expect(err.code).toBe('INTERNAL_ERROR');
      expect(err.getStatus()).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(err.message).toContain('24 hours');
    });

    it('DB transaction fails: neither status nor deletion request persists', async () => {
      transactionShouldFail = true;
      queryResults = [
        [activeOrg], // findById
      ];

      const err = await service.initiateOrgDeletion('org-1', 'user-1').catch((e) => e);
      expect(err).toBeInstanceOf(Error);
      expect(mockBillingService.cancelSubscription).not.toHaveBeenCalled();
      expect(mockEmailQueue.queueEmailBulk).not.toHaveBeenCalled();
    });

    it('notification failure: deletion still succeeds (fire-and-forget)', async () => {
      mockNotificationsService.notify.mockRejectedValueOnce(new Error('Redis down'));
      queryResults = [
        [activeOrg],     // findById
        [],              // tx: update org status
        [],              // tx: insert deletion request
        [{ userId: 'user-1', email: 'owner@test.com', name: 'Owner' }], // members
        [{ name: 'Owner', email: 'owner@test.com' }], // owner
      ];

      const result = await service.initiateOrgDeletion('org-1', 'user-1');
      expect(result.deletesAt).toBeDefined();
      expect(mockAuditWriter.write).toHaveBeenCalled();
    });
  });

  describe('cancelOrgDeletion', () => {
    const pendingOrg = {
      id: 'org-1', name: 'Test Org', slug: 'test-org', plan: 'pro',
      ownerId: 'user-1', deletionStatus: 'pending_deletion',
    };

    it('happy path: status reverted, notification sent, audit logged', async () => {
      queryResults = [
        [pendingOrg],    // findById
        [],              // update org status
        [],              // update deletion request
        [{ userId: 'user-1', email: 'owner@test.com' }], // member query
        [{ name: 'Owner' }], // owner query
      ];

      await service.cancelOrgDeletion('org-1', 'user-1');

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({ category: 'org_lifecycle', severity: 'success' }),
      );
      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'org.deletion_cancelled', orgId: 'org-1' }),
      );
    });

    it('throws 409 when org is not pending deletion', async () => {
      queryResults = [[{ ...pendingOrg, deletionStatus: 'active' }]];

      const err = await service.cancelOrgDeletion('org-1', 'user-1').catch((e) => e);
      expect(err).toBeInstanceOf(AppException);
      expect(err.code).toBe('CONFLICT');
    });

    it('throws 404 when org not found', async () => {
      queryResults = [[]];

      const err = await service.cancelOrgDeletion('org-missing', 'user-1').catch((e) => e);
      expect(err).toBeInstanceOf(AppException);
      expect(err.code).toBe('NOT_FOUND');
    });
  });
});
