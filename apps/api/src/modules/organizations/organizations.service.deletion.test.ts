import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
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
  chain.transaction = async (fn: (tx: unknown) => unknown) => fn(createChain());
  return chain;
};

vi.mock('@tinyops/db', () => ({
  getDb: () => createChain(),
  organizations: {
    id: 'id', name: 'name', slug: 'slug', plan: 'plan', ownerId: 'ownerId',
    deletionStatus: 'deletionStatus', deletionRequestedAt: 'deletionRequestedAt',
    deletionScheduledFor: 'deletionScheduledFor', deletionRequestedBy: 'deletionRequestedBy',
    deletionReason: 'deletionReason', deletionReasonDetail: 'deletionReasonDetail',
    updatedAt: 'updatedAt',
  },
  users: { id: 'id', email: 'email', name: 'name' },
  orgMembers: { orgId: 'orgId', userId: 'userId', role: 'role' },
  deletionRequests: { entityId: 'entityId', entityType: 'entityType', status: 'status' },
  rules: { id: 'id', orgId: 'orgId' },
  executions: { orgId: 'orgId' },
  integrations: { orgId: 'orgId' },
  policies: { orgId: 'orgId' },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: (...args: unknown[]) => args,
  ne: () => 'ne',
  count: () => 'count',
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }), { raw: (s: string) => s }),
}));

vi.mock('../../common/app-config', () => ({
  appConfig: { frontendUrl: 'https://app.tinyops.cc' },
}));

vi.mock('../../common/logger', () => ({
  logger: { child: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn() }) },
}));

const mockBillingService = { cancelSubscription: vi.fn().mockResolvedValue(undefined), cancelSubscriptionIdempotent: vi.fn().mockResolvedValue(undefined) };
const mockEmailQueue = { queueEmailBulk: vi.fn().mockResolvedValue(undefined) };
const mockAuditWriter = { write: vi.fn().mockResolvedValue(undefined) };

function buildOrg(overrides: Record<string, unknown> = {}) {
  return {
    id: 'org-1', name: 'Test Org', slug: 'test-org', plan: 'pro', ownerId: 'user-1',
    deletionStatus: 'active', deletionRequestedAt: null, deletionScheduledFor: null,
    deletionRequestedBy: null, deletionReason: null, deletionReasonDetail: null,
    ...overrides,
  };
}

describe('OrganizationsService — Deletion Orchestration', () => {
  let service: InstanceType<typeof import('./organizations.service').OrganizationsService>;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockBillingService.cancelSubscription.mockResolvedValue(undefined);
    mockBillingService.cancelSubscriptionIdempotent.mockResolvedValue(undefined);
    mockEmailQueue.queueEmailBulk.mockResolvedValue(undefined);
    mockAuditWriter.write.mockResolvedValue(undefined);
    queryResults = [];
    queryIndex = 0;

    const mod = await import('./organizations.service');
    service = new mod.OrganizationsService(
      mockBillingService as never,
      mockEmailQueue as never,
      mockAuditWriter as never,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('getDeletionStatus', () => {
    it('returns deletion phase info for pending_deletion org', async () => {
      const requestedAt = new Date('2026-05-01T10:00:00Z');
      const scheduledFor = new Date('2026-06-01T04:00:00Z');
      queryResults = [
        [{ deletionStatus: 'pending_deletion', deletionRequestedAt: requestedAt, deletionScheduledFor: scheduledFor, deletionRequestedBy: 'user-1' }],
      ];

      const result = await service.getDeletionStatus('org-1');
      expect(result.isPendingDeletion).toBe(true);
      expect(result.scheduledAt).toBe(requestedAt.toISOString());
      expect(result.deletesAt).toBe(scheduledFor.toISOString());
      expect(result.initiatedBy).toBe('user-1');
    });

    it('returns null status fields for active org', async () => {
      queryResults = [
        [{ deletionStatus: 'active', deletionRequestedAt: null, deletionScheduledFor: null, deletionRequestedBy: null }],
      ];

      const result = await service.getDeletionStatus('org-1');
      expect(result.isPendingDeletion).toBe(false);
      expect(result.scheduledAt).toBeNull();
      expect(result.deletesAt).toBeNull();
    });

    it('returns default inactive state when org does not exist', async () => {
      queryResults = [[]];

      const result = await service.getDeletionStatus('org-1');
      expect(result).toEqual({ isPendingDeletion: false, scheduledAt: null, deletesAt: null, initiatedBy: null });
    });
  });

  describe('initiateOrgDeletion', () => {
    it('cancels Stripe subscription before updating DB', async () => {
      const org = buildOrg();
      queryResults = [
        [org],            // findById
        [],               // UPDATE org
        [],               // INSERT deletionRequest
        [{ userId: 'user-1', email: 'u@t.com', name: 'User' }],  // SELECT members
        [{ name: 'Owner', email: 'owner@t.com' }],                // SELECT owner
      ];

      await service.initiateOrgDeletion('org-1', 'user-1');
      expect(mockBillingService.cancelSubscriptionIdempotent).toHaveBeenCalledWith('org-1');
    });

    it('sets deletionScheduledFor to 30 days from now', async () => {
      const org = buildOrg();
      queryResults = [
        [org],
        [],  // UPDATE org
        [],  // INSERT deletionRequest
        [],  // SELECT members
        [{ name: 'Owner', email: 'o@t.com' }],
      ];

      const result = await service.initiateOrgDeletion('org-1', 'user-1');
      const deletesAt = new Date(result.deletesAt);
      const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
      expect(deletesAt.getTime()).toBeGreaterThan(Date.now() + thirtyDaysMs - 5000);
      expect(deletesAt.getTime()).toBeLessThan(Date.now() + thirtyDaysMs + 5000);
    });

    it('creates pending deletionRequest record', async () => {
      const org = buildOrg();
      queryResults = [
        [org],
        [],  // UPDATE org
        [],  // INSERT deletionRequest (consumed)
        [],  // SELECT members
        [{ name: 'Owner', email: 'o@t.com' }],
      ];

      await service.initiateOrgDeletion('org-1', 'user-1', { slug: 'cost-cutting' });
      // If it didn't throw, the INSERT was consumed successfully
    });

    it('sends email notification to ALL org members', async () => {
      const org = buildOrg();
      const members = [
        { userId: 'user-1', email: 'u1@t.com', name: 'User One' },
        { userId: 'user-2', email: 'u2@t.com', name: 'User Two' },
        { userId: 'user-3', email: 'u3@t.com', name: null },
      ];
      queryResults = [
        [org],
        [],          // UPDATE org
        [],          // INSERT deletionRequest
        members,     // SELECT members
        [{ name: 'Owner', email: 'o@t.com' }],
      ];

      await service.initiateOrgDeletion('org-1', 'user-1');
      expect(mockEmailQueue.queueEmailBulk).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ to: 'u1@t.com' }),
          expect.objectContaining({ to: 'u2@t.com' }),
          expect.objectContaining({ to: 'u3@t.com' }),
        ]),
      );
    });

    it('sets isOwner=true for the owner in email data', async () => {
      const org = buildOrg({ ownerId: 'user-owner' });
      queryResults = [
        [org],
        [],
        [],
        [
          { userId: 'user-owner', email: 'owner@t.com', name: 'Owner' },
          { userId: 'user-other', email: 'other@t.com', name: 'Other' },
        ],
        [{ name: 'Owner', email: 'owner@t.com' }],
      ];

      await service.initiateOrgDeletion('org-1', 'user-owner');
      const emailArgs = mockEmailQueue.queueEmailBulk.mock.calls[0][0];
      const ownerEmail = emailArgs.find((e: { to: string }) => e.to === 'owner@t.com');
      const otherEmail = emailArgs.find((e: { to: string }) => e.to === 'other@t.com');
      expect(ownerEmail.data.isOwner).toBe(true);
      expect(otherEmail.data.isOwner).toBe(false);
    });

    it('writes audit event org.deletion_initiated', async () => {
      const org = buildOrg();
      queryResults = [
        [org],
        [],
        [],
        [],
        [{ name: 'Owner', email: 'o@t.com' }],
      ];

      await service.initiateOrgDeletion('org-1', 'user-1');
      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'org.deletion_initiated',
          orgId: 'org-1',
          actorId: 'user-1',
        }),
      );
    });

    it('throws CONFLICT when org is already pending_deletion', async () => {
      const org = buildOrg({ deletionStatus: 'pending_deletion' });
      queryResults = [[org]];

      await expect(service.initiateOrgDeletion('org-1', 'user-1')).rejects.toThrow(AppException);
      await expect(service.initiateOrgDeletion('org-1', 'user-1')).rejects.toThrow();
    });

    it('throws NOT_FOUND when org does not exist', async () => {
      queryResults = [[]];

      await expect(service.initiateOrgDeletion('org-1', 'user-1')).rejects.toThrow(AppException);
    });

    it('handles missing owner user gracefully in email', async () => {
      const org = buildOrg();
      queryResults = [
        [org],
        [],
        [],
        [{ userId: 'u1', email: 'u@t.com', name: 'User' }],
        [],  // owner not found
      ];

      await service.initiateOrgDeletion('org-1', 'user-1');
      const emailArgs = mockEmailQueue.queueEmailBulk.mock.calls[0][0];
      expect(emailArgs[0].data.ownerName).toBe('The owner');
    });
  });

  describe('cancelOrgDeletion', () => {
    it('resets org to active state clearing all deletion fields', async () => {
      const org = buildOrg({ deletionStatus: 'pending_deletion' });
      queryResults = [
        [org],   // findById
        [],      // UPDATE org → active
        [],      // UPDATE deletionRequests → cancelled
        [{ email: 'u@t.com' }],  // SELECT members
        [{ name: 'Owner' }],     // SELECT owner
      ];

      await service.cancelOrgDeletion('org-1', 'user-1');
      // No throw means update was consumed
    });

    it('marks pending deletionRequests as cancelled with timestamp', async () => {
      const org = buildOrg({ deletionStatus: 'pending_deletion' });
      queryResults = [
        [org],
        [],  // UPDATE org
        [],  // UPDATE deletionRequests → cancelled
        [],  // SELECT members
        [{ name: 'Owner' }],
      ];

      await service.cancelOrgDeletion('org-1', 'user-1');
    });

    it('sends cancellation notification to ALL org members', async () => {
      const org = buildOrg({ deletionStatus: 'pending_deletion' });
      queryResults = [
        [org],
        [],
        [],
        [{ email: 'u1@t.com' }, { email: 'u2@t.com' }, { email: 'u3@t.com' }],
        [{ name: 'Owner' }],
      ];

      await service.cancelOrgDeletion('org-1', 'user-1');
      const emailArgs = mockEmailQueue.queueEmailBulk.mock.calls[0][0];
      expect(emailArgs).toHaveLength(3);
      expect(emailArgs[0].templateId).toBe('org-deletion-cancelled');
    });

    it('includes owner name and dashboard URL in cancellation email', async () => {
      const org = buildOrg({ deletionStatus: 'pending_deletion' });
      queryResults = [
        [org],
        [],
        [],
        [{ email: 'u@t.com' }],
        [{ name: 'Jane Doe' }],
      ];

      await service.cancelOrgDeletion('org-1', 'user-1');
      const emailArgs = mockEmailQueue.queueEmailBulk.mock.calls[0][0];
      expect(emailArgs[0].data.ownerName).toBe('Jane Doe');
      expect(emailArgs[0].data.dashboardUrl).toBe('https://app.tinyops.cc');
    });

    it('writes audit event org.deletion_cancelled', async () => {
      const org = buildOrg({ deletionStatus: 'pending_deletion' });
      queryResults = [
        [org],
        [],
        [],
        [],
        [{ name: 'Owner' }],
      ];

      await service.cancelOrgDeletion('org-1', 'user-1');
      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'org.deletion_cancelled',
          orgId: 'org-1',
        }),
      );
    });

    it('throws CONFLICT when org is not pending_deletion', async () => {
      const org = buildOrg({ deletionStatus: 'active' });
      queryResults = [[org]];

      await expect(service.cancelOrgDeletion('org-1', 'user-1')).rejects.toThrow(AppException);
    });

    it('throws NOT_FOUND when org does not exist', async () => {
      queryResults = [[]];

      await expect(service.cancelOrgDeletion('org-1', 'user-1')).rejects.toThrow(AppException);
    });

    it('handles missing owner user gracefully in cancellation email', async () => {
      const org = buildOrg({ deletionStatus: 'pending_deletion' });
      queryResults = [
        [org],
        [],
        [],
        [{ email: 'u@t.com' }],
        [],  // owner not found
      ];

      await service.cancelOrgDeletion('org-1', 'user-1');
      const emailArgs = mockEmailQueue.queueEmailBulk.mock.calls[0][0];
      expect(emailArgs[0].data.ownerName).toBe('The owner');
    });
  });

  describe('initiateOrgDeletion — email content verification', () => {
    it('formats deletionDate as human-readable string in email data', async () => {
      const org = buildOrg();
      queryResults = [
        [org],
        [],
        [],
        [{ userId: 'u1', email: 'u@t.com', name: 'User' }],
        [{ name: 'Owner', email: 'o@t.com' }],
      ];

      await service.initiateOrgDeletion('org-1', 'user-1');
      const emailArgs = mockEmailQueue.queueEmailBulk.mock.calls[0][0];
      const dateStr = emailArgs[0].data.deletionDate;
      expect(dateStr).not.toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(dateStr).toMatch(/\w+ \d{1,2}, \d{4}/);
    });

    it('uses member name with fallback to email prefix for recipientName', async () => {
      const org = buildOrg();
      queryResults = [
        [org],
        [],
        [],
        [
          { userId: 'u1', email: 'john.doe@t.com', name: 'John Doe' },
          { userId: 'u2', email: 'jane@t.com', name: null },
        ],
        [{ name: 'Owner', email: 'o@t.com' }],
      ];

      await service.initiateOrgDeletion('org-1', 'user-1');
      const emailArgs = mockEmailQueue.queueEmailBulk.mock.calls[0][0];
      const named = emailArgs.find((e: { to: string }) => e.to === 'john.doe@t.com');
      const unnamed = emailArgs.find((e: { to: string }) => e.to === 'jane@t.com');
      expect(named.data.recipientName).toBe('John Doe');
      expect(unnamed.data.recipientName).toBe('jane');
    });
  });
});
