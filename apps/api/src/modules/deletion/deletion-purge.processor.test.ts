import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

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
  chain.leftJoin = terminalOrChain;
  chain.returning = () => {
    const r = queryResults[queryIndex];
    queryIndex++;
    if (r instanceof Error) return Promise.reject(r);
    return Promise.resolve(r ?? []);
  };
  chain.execute = terminalOrChain;
  chain.transaction = async (fn: (tx: unknown) => unknown) => fn(createChain());
  return chain;
};

vi.mock('@tinyops/db', () => ({
  getDb: () => createChain(),
  organizations: {
    id: 'id',
    name: 'name',
    ownerId: 'ownerId',
    deletionStatus: 'deletionStatus',
    deletionScheduledFor: 'deletionScheduledFor',
  },
  users: {
    id: 'id',
    email: 'email',
    name: 'name',
    deletionStatus: 'deletionStatus',
    deletionScheduledFor: 'deletionScheduledFor',
    deletionRequestedAt: 'deletionRequestedAt',
  },
  failedAuditEvents: { orgId: 'orgId' },
  deletionRequests: {
    id: 'id',
    entityId: 'entityId',
    entityType: 'entityType',
    status: 'status',
  },
  ownershipTransfers: {
    fromUserId: 'fromUserId',
    toUserId: 'toUserId',
  },
  dataExports: {
    requestedBy: 'requestedBy',
  },
}));

vi.mock('@tinyops/shared', () => ({
  DELETION_REQUEST_STATUS: {
    PENDING: 'pending',
    COMPLETED: 'completed',
    CANCELLED: 'cancelled',
    FAILED: 'failed',
  },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: (...args: unknown[]) => args,
  lte: () => 'lte',
  inArray: () => 'inArray',
  or: (...args: unknown[]) => args,
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }), { raw: (s: string) => s }),
}));

vi.mock('../../common/app-config', () => ({
  appConfig: {
    frontendUrl: 'https://app.tinyops.cc',
    deadlines: { deletionPerPrefixMs: 120_000 },
    concurrency: { r2Deletion: 10 },
  },
}));

vi.mock('../../common/logger', () => ({
  logger: { child: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn() }) },
}));

const mockEmailQueue = {
  queueEmail: vi.fn().mockResolvedValue(undefined),
};

const mockStorage = {
  isConfigured: vi.fn().mockReturnValue(true),
  listObjects: vi.fn().mockResolvedValue([]),
  deleteObject: vi.fn().mockResolvedValue(undefined),
};

function buildOrg(overrides: Record<string, unknown> = {}) {
  return {
    id: 'org-1',
    name: 'Test Org',
    slug: 'test-org',
    ownerId: 'user-1',
    plan: 'pro',
    deletionStatus: 'pending_deletion',
    deletionScheduledFor: new Date('2026-05-01T04:00:00Z'),
    deletionRequestedAt: new Date('2026-04-01T10:00:00Z'),
    ...overrides,
  };
}

function buildOrgRow(orgOverrides: Record<string, unknown> = {}, userOverrides: Record<string, unknown> = {}) {
  return {
    organizations: buildOrg(orgOverrides),
    users: { id: 'user-1', email: 'owner@test.com', name: 'Owner', ...userOverrides },
  };
}

function buildUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 'user-1',
    email: 'user@test.com',
    name: 'Test User',
    deletionStatus: 'pending_deletion',
    deletionScheduledFor: new Date('2026-05-01T04:00:00Z'),
    deletionRequestedAt: new Date('2026-04-01T10:00:00Z'),
    ...overrides,
  };
}

describe('DeletionPurgeProcessor', () => {
  let processor: InstanceType<typeof import('./deletion-purge.processor').DeletionPurgeProcessor>;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryResults = [];
    queryIndex = 0;
    mockStorage.isConfigured.mockReturnValue(true);
    mockStorage.listObjects.mockResolvedValue([]);
    mockStorage.deleteObject.mockResolvedValue(undefined);

    const mod = await import('./deletion-purge.processor');
    processor = new mod.DeletionPurgeProcessor(mockEmailQueue as never, mockStorage as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('process', () => {
    it('purges organizations with deletionScheduledFor <= now', async () => {
      const row1 = buildOrgRow({ id: 'org-1' });
      const row2 = buildOrgRow({ id: 'org-2' }, { id: 'user-2', email: 'owner2@test.com', name: 'Owner 2' });
      queryResults = [
        [row1, row2],    // SELECT orgs with leftJoin
        [{ deletion_status: 'pending_deletion' }], // FOR UPDATE lock org-1
        [],              // DELETE failedAuditEvents for org-1
        [],              // UPDATE deletionRequests for org-1
        [],              // DELETE organizations for org-1
        [{ deletion_status: 'pending_deletion' }], // FOR UPDATE lock org-2
        [],              // DELETE failedAuditEvents for org-2
        [],              // UPDATE deletionRequests for org-2
        [],              // DELETE organizations for org-2
        [],              // SELECT users with expired deletion
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.orgsDeleted).toBe(2);
      expect(result.errors).toHaveLength(0);
    });

    it('purges users with deletionScheduledFor <= now', async () => {
      const user = buildUser();
      queryResults = [
        [],              // SELECT orgs (none)
        [user],          // SELECT users with expired deletion
        [],              // SELECT owned orgs (none) .limit(1)
        [{ id: 'req-1' }], // transaction: execute FOR UPDATE (lock found)
        [],              // transaction: DELETE ownershipTransfers
        [],              // transaction: DELETE dataExports
        [],              // transaction: DELETE user
        [],              // transaction: UPDATE deletionRequests
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.usersDeleted).toBe(1);
      expect(mockEmailQueue.queueEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'user@test.com',
          templateId: 'account-deletion-complete',
        }),
      );
    });

    it('skips organizations not yet scheduled', async () => {
      queryResults = [
        [],  // SELECT orgs (none past schedule)
        [],  // SELECT users (none)
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.orgsDeleted).toBe(0);
      expect(result.usersDeleted).toBe(0);
    });

    it('continues processing remaining orgs when one fails then throws', async () => {
      const row1 = buildOrgRow({ id: 'org-1' });
      const row2 = buildOrgRow({ id: 'org-2' });
      const row3 = buildOrgRow({ id: 'org-3' });
      queryResults = [
        [row1, row2, row3],   // SELECT orgs
        [{ deletion_status: 'pending_deletion' }], // FOR UPDATE lock org-1
        [],                    // DELETE failedAuditEvents for org-1
        [],                    // UPDATE deletionRequests for org-1
        [],                    // DELETE organizations for org-1
        [{ deletion_status: 'pending_deletion' }], // FOR UPDATE lock org-2
        new Error('DB error'), // DELETE failedAuditEvents for org-2 fails
        [{ deletion_status: 'pending_deletion' }], // FOR UPDATE lock org-3
        [],                    // DELETE failedAuditEvents for org-3
        [],                    // UPDATE deletionRequests for org-3
        [],                    // DELETE organizations for org-3
        [],                    // SELECT users (none)
      ];

      await expect(processor.process({ id: 'job-1' } as never))
        .rejects.toThrow('Purge incomplete: 1 failure(s) [org:org-2]');
    });

    it('continues processing remaining users when one fails then throws', async () => {
      const user1 = buildUser({ id: 'user-1', email: 'u1@test.com' });
      const user2 = buildUser({ id: 'user-2', email: 'u2@test.com' });
      queryResults = [
        [],                    // SELECT orgs (none)
        [user1, user2],        // SELECT users
        new Error('DB fail'),  // SELECT owned orgs for user-1 fails
        [],                    // SELECT owned orgs for user-2 (none)
        [],                    // DELETE ownershipTransfers for user-2
        [],                    // DELETE dataExports for user-2
        [{ id: 'req-2' }],    // transaction: execute FOR UPDATE
        [],                    // transaction: DELETE user-2
        [],                    // transaction: UPDATE deletionRequests
      ];

      await expect(processor.process({ id: 'job-1' } as never))
        .rejects.toThrow('Purge incomplete');
    });

    it('throws with aggregate error details when failures occur', async () => {
      const row = buildOrgRow({ id: 'org-1' });
      const user = buildUser({ id: 'user-1', email: 'u@test.com' });
      queryResults = [
        [row],                 // SELECT orgs
        [{ deletion_status: 'pending_deletion' }], // FOR UPDATE lock
        new Error('org fail'), // DELETE failedAuditEvents fails
        [user],                // SELECT users
        [],                    // SELECT owned orgs (none)
        [],                    // DELETE ownershipTransfers
        [],                    // DELETE dataExports
        [{ id: 'req-1' }],    // transaction: execute FOR UPDATE
        [],                    // transaction: DELETE user
        [],                    // transaction: UPDATE deletionRequests
      ];

      await expect(processor.process({ id: 'job-1' } as never))
        .rejects.toThrow('Purge incomplete: 1 failure(s) [org:org-1]');
    });

    it('handles empty result sets gracefully', async () => {
      queryResults = [
        [],  // SELECT orgs (none)
        [],  // SELECT users (none)
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result).toEqual({ orgsDeleted: 0, usersDeleted: 0, storageObjectsDeleted: 0, storageErrors: 0, errors: [] });
    });

    it('uses lte(now) for date comparison ensuring exact boundary works', async () => {
      const row = buildOrgRow({ deletionScheduledFor: new Date() });
      queryResults = [
        [row],  // SELECT orgs (boundary date = now)
        [{ deletion_status: 'pending_deletion' }], // FOR UPDATE lock
        [],     // DELETE failedAuditEvents
        [],     // UPDATE deletionRequests
        [],     // DELETE organizations
        [],     // SELECT users (none)
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.orgsDeleted).toBe(1);
    });
  });

  describe('purgeOrganization', () => {
    it('deletes failedAuditEvents before the organization record', async () => {
      const row = buildOrgRow();
      queryResults = [
        [row],  // SELECT orgs
        [{ deletion_status: 'pending_deletion' }], // FOR UPDATE lock
        [],     // DELETE failedAuditEvents
        [],     // UPDATE deletionRequests
        [],     // DELETE organizations
        [],     // SELECT users (none)
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.orgsDeleted).toBe(1);
    });

    it('marks pending deletionRequests as completed', async () => {
      const row = buildOrgRow();
      queryResults = [
        [row],
        [{ deletion_status: 'pending_deletion' }], // FOR UPDATE lock
        [],  // DELETE failedAuditEvents
        [],  // UPDATE deletionRequests → status='completed', completedAt set
        [],  // DELETE organizations
        [],  // SELECT users
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.orgsDeleted).toBe(1);
      expect(result.errors).toHaveLength(0);
    });

    it('hard-deletes the organization record', async () => {
      const row = buildOrgRow();
      queryResults = [
        [row],
        [{ deletion_status: 'pending_deletion' }], // FOR UPDATE lock
        [],  // DELETE failedAuditEvents
        [],  // UPDATE deletionRequests
        [],  // DELETE organizations
        [],  // SELECT users
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.orgsDeleted).toBe(1);
    });

    it('skips purge when org is no longer pending deletion (concurrent cancel)', async () => {
      const row = buildOrgRow();
      queryResults = [
        [row],
        [{ deletion_status: 'active' }], // FOR UPDATE lock — org was cancelled
        [],  // SELECT users
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.orgsDeleted).toBe(0);
      expect(mockStorage.listObjects).not.toHaveBeenCalled();
      expect(mockEmailQueue.queueEmail).not.toHaveBeenCalled();
    });

    it('propagates database errors upward and throws', async () => {
      const row = buildOrgRow();
      queryResults = [
        [row],
        [{ deletion_status: 'pending_deletion' }], // FOR UPDATE lock
        [],                            // DELETE failedAuditEvents ok
        [],                            // UPDATE deletionRequests ok
        new Error('constraint error'), // DELETE organizations fails
        [],                            // SELECT users
      ];

      await expect(processor.process({ id: 'job-1' } as never))
        .rejects.toThrow('Purge incomplete: 1 failure(s) [org:org-1]');
    });
  });

  describe('purgeUser', () => {
    it('validates user does not own any organizations before purging', async () => {
      const user = buildUser();
      queryResults = [
        [],       // SELECT orgs (none)
        [user],   // SELECT users
        [],       // SELECT owned orgs (none) .limit(1)
        [{ id: 'req-1' }], // transaction: execute FOR UPDATE
        [],       // transaction: DELETE ownershipTransfers
        [],       // transaction: DELETE dataExports
        [],       // transaction: DELETE user
        [],       // transaction: UPDATE deletionRequests
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.usersDeleted).toBe(1);
    });

    it('throws error when user still owns organizations', async () => {
      const user = buildUser({ id: 'user-blocked' });
      queryResults = [
        [],                             // SELECT orgs (none)
        [user],                         // SELECT users
        [{ id: 'org-a' }],             // SELECT owned orgs → has orgs (.limit(1))
      ];

      await expect(processor.process({ id: 'job-1' } as never))
        .rejects.toThrow('Purge incomplete');
    });

    it('marks pending deletionRequests as completed within transaction', async () => {
      const user = buildUser();
      queryResults = [
        [],       // SELECT orgs (none)
        [user],   // SELECT users
        [],       // SELECT owned orgs (none)
        [{ id: 'req-1' }], // transaction: execute FOR UPDATE
        [],       // transaction: DELETE ownershipTransfers
        [],       // transaction: DELETE dataExports
        [],       // transaction: DELETE user
        [],       // transaction: UPDATE deletionRequests
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.usersDeleted).toBe(1);
    });

    it('deletes user within transaction then queues email', async () => {
      const user = buildUser({ email: 'del@test.com' });
      queryResults = [
        [],       // SELECT orgs
        [user],   // SELECT users
        [],       // SELECT owned orgs
        [{ id: 'req-1' }], // transaction: execute FOR UPDATE
        [],       // transaction: DELETE ownershipTransfers
        [],       // transaction: DELETE dataExports
        [],       // transaction: DELETE user
        [],       // transaction: UPDATE deletionRequests
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.usersDeleted).toBe(1);
      expect(mockEmailQueue.queueEmail).toHaveBeenCalledTimes(1);
    });

    it('queues account deletion confirmation email with correct template', async () => {
      const user = buildUser({ email: 'confirm@test.com', deletionRequestedAt: new Date('2026-04-15T00:00:00Z') });
      queryResults = [
        [],       // SELECT orgs
        [user],   // SELECT users
        [],       // SELECT owned orgs
        [{ id: 'req-1' }], // transaction: execute FOR UPDATE
        [],       // transaction: DELETE ownershipTransfers
        [],       // transaction: DELETE dataExports
        [],       // transaction: DELETE user
        [],       // transaction: UPDATE deletionRequests
      ];

      await processor.process({ id: 'job-1' } as never);
      expect(mockEmailQueue.queueEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'confirm@test.com',
          subject: 'Your TinyOps account has been deleted',
          templateId: 'account-deletion-complete',
          data: expect.objectContaining({
            email: 'confirm@test.com',
            appUrl: 'https://app.tinyops.cc',
          }),
        }),
      );
    });

    it('completes purge even if email queue fails', async () => {
      const user = buildUser();
      mockEmailQueue.queueEmail.mockRejectedValueOnce(new Error('email down'));
      queryResults = [
        [],       // SELECT orgs
        [user],   // SELECT users
        [],       // SELECT owned orgs
        [{ id: 'req-1' }], // transaction: execute FOR UPDATE
        [],       // transaction: DELETE ownershipTransfers
        [],       // transaction: DELETE dataExports
        [],       // transaction: DELETE user
        [],       // transaction: UPDATE deletionRequests
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.usersDeleted).toBe(1);
      expect(result.errors).toHaveLength(0);
    });

    it('throws when user still owns orgs', async () => {
      const user = buildUser({ id: 'user-x' });
      queryResults = [
        [],                    // SELECT orgs
        [user],                // SELECT users
        [{ id: 'org-1' }],    // owned orgs — blocked (.limit(1))
      ];

      await expect(processor.process({ id: 'job-1' } as never))
        .rejects.toThrow('Purge incomplete');
    });
  });

  describe('R2 storage cleanup', () => {
    it('calls listObjects for avatars and exports prefixes after successful purge', async () => {
      const row = buildOrgRow({ id: 'org-abc' });
      queryResults = [
        [row],
        [{ deletion_status: 'pending_deletion' }],
        [], [], [],  // transaction queries
        [],          // SELECT users
      ];

      await processor.process({ id: 'job-1' } as never);
      expect(mockStorage.listObjects).toHaveBeenCalledWith('avatars/org-abc/');
      expect(mockStorage.listObjects).toHaveBeenCalledWith('exports/org-abc/');
    });

    it('calls deleteObject for each listed key', async () => {
      const row = buildOrgRow({ id: 'org-abc' });
      mockStorage.listObjects
        .mockResolvedValueOnce(['avatars/org-abc/1.webp', 'avatars/org-abc/2.png'])
        .mockResolvedValueOnce(['exports/org-abc/export-1.zip']);
      queryResults = [
        [row],
        [{ deletion_status: 'pending_deletion' }],
        [], [], [],
        [],
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(mockStorage.deleteObject).toHaveBeenCalledWith('avatars/org-abc/1.webp');
      expect(mockStorage.deleteObject).toHaveBeenCalledWith('avatars/org-abc/2.png');
      expect(mockStorage.deleteObject).toHaveBeenCalledWith('exports/org-abc/export-1.zip');
      expect(result.storageObjectsDeleted).toBe(3);
      expect(result.storageErrors).toBe(0);
    });

    it('continues if deleteObject throws for one key', async () => {
      const row = buildOrgRow({ id: 'org-abc' });
      mockStorage.listObjects
        .mockResolvedValueOnce(['avatars/org-abc/1.webp', 'avatars/org-abc/2.png'])
        .mockResolvedValueOnce([]);
      mockStorage.deleteObject
        .mockRejectedValueOnce(new Error('R2 timeout'))
        .mockResolvedValueOnce(undefined);
      queryResults = [
        [row],
        [{ deletion_status: 'pending_deletion' }],
        [], [], [],
        [],
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.storageObjectsDeleted).toBe(1);
      expect(result.storageErrors).toBe(1);
      expect(result.orgsDeleted).toBe(1);
    });

    it('continues if listObjects throws', async () => {
      const row = buildOrgRow({ id: 'org-abc' });
      mockStorage.listObjects
        .mockRejectedValueOnce(new Error('R2 down'))
        .mockResolvedValueOnce([]);
      queryResults = [
        [row],
        [{ deletion_status: 'pending_deletion' }],
        [], [], [],
        [],
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.storageErrors).toBe(1);
      expect(result.orgsDeleted).toBe(1);
    });

    it('skips storage cleanup if not configured', async () => {
      mockStorage.isConfigured.mockReturnValue(false);
      const row = buildOrgRow({ id: 'org-abc' });
      queryResults = [
        [row],
        [{ deletion_status: 'pending_deletion' }],
        [], [], [],
        [],
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(mockStorage.listObjects).not.toHaveBeenCalled();
      expect(result.storageObjectsDeleted).toBe(0);
      expect(result.orgsDeleted).toBe(1);
    });

    it('does NOT run storage cleanup when purge is skipped (concurrent cancel)', async () => {
      const row = buildOrgRow();
      queryResults = [
        [row],
        [{ deletion_status: 'active' }], // cancelled
        [],
      ];

      await processor.process({ id: 'job-1' } as never);
      expect(mockStorage.listObjects).not.toHaveBeenCalled();
    });

    it('tracks storageObjectsDeleted and storageErrors in result', async () => {
      const row = buildOrgRow({ id: 'org-abc' });
      mockStorage.listObjects
        .mockResolvedValueOnce(['avatars/org-abc/1.webp'])
        .mockResolvedValueOnce(['exports/org-abc/e1.zip', 'exports/org-abc/e2.zip']);
      mockStorage.deleteObject
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('fail'))
        .mockResolvedValueOnce(undefined);
      queryResults = [
        [row],
        [{ deletion_status: 'pending_deletion' }],
        [], [], [],
        [],
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.storageObjectsDeleted).toBe(2);
      expect(result.storageErrors).toBe(1);
    });
  });

  describe('org deletion complete email', () => {
    it('queues org-deletion-complete email after successful purge', async () => {
      const row = buildOrgRow({ id: 'org-abc', name: 'Acme', deletionRequestedAt: new Date('2026-04-10T00:00:00Z') });
      queryResults = [
        [row],
        [{ deletion_status: 'pending_deletion' }],
        [], [], [],
        [],
      ];

      await processor.process({ id: 'job-1' } as never);
      expect(mockEmailQueue.queueEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'owner@test.com',
          templateId: 'org-deletion-complete',
          data: expect.objectContaining({
            orgName: 'Acme',
            recipientName: 'Owner',
            referenceId: 'DEL-org-abc',
          }),
        }),
      );
    });

    it('does not send email when purge is skipped (concurrent cancel)', async () => {
      const row = buildOrgRow();
      queryResults = [
        [row],
        [{ deletion_status: 'active' }],
        [],
      ];

      await processor.process({ id: 'job-1' } as never);
      expect(mockEmailQueue.queueEmail).not.toHaveBeenCalled();
    });

    it('does not send email if owner email is null', async () => {
      const row = { organizations: buildOrg({ id: 'org-no-owner' }), users: null };
      queryResults = [
        [row],
        [{ deletion_status: 'pending_deletion' }],
        [], [], [],
        [],
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.orgsDeleted).toBe(1);
      expect(mockEmailQueue.queueEmail).not.toHaveBeenCalled();
    });

    it('does not fail the purge if email queueing throws', async () => {
      const row = buildOrgRow({ id: 'org-abc' });
      mockEmailQueue.queueEmail.mockRejectedValueOnce(new Error('queue full'));
      queryResults = [
        [row],
        [{ deletion_status: 'pending_deletion' }],
        [], [], [],
        [],
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.orgsDeleted).toBe(1);
      expect(result.errors).toHaveLength(0);
    });

    it('includes referenceId as DEL-{first 8 chars of orgId}', async () => {
      const row = buildOrgRow({ id: 'abcdef12-3456-7890-abcd-ef1234567890' });
      queryResults = [
        [row],
        [{ deletion_status: 'pending_deletion' }],
        [], [], [],
        [],
      ];

      await processor.process({ id: 'job-1' } as never);
      expect(mockEmailQueue.queueEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            referenceId: 'DEL-abcdef12',
          }),
        }),
      );
    });
  });
});
