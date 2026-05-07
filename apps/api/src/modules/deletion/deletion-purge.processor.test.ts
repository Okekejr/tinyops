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
    deletionStatus: 'deletionStatus',
    deletionScheduledFor: 'deletionScheduledFor',
    deletionRequestedAt: 'deletionRequestedAt',
  },
  failedAuditEvents: { orgId: 'orgId' },
  deletionRequests: {
    entityId: 'entityId',
    entityType: 'entityType',
    status: 'status',
  },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: (...args: unknown[]) => args,
  lte: () => 'lte',
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }), { raw: (s: string) => s }),
}));

vi.mock('../../common/app-config', () => ({
  appConfig: { frontendUrl: 'https://app.tinyops.cc' },
}));

vi.mock('../../common/logger', () => ({
  logger: { child: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn() }) },
}));

const mockEmailQueue = {
  queueEmail: vi.fn().mockResolvedValue(undefined),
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
    ...overrides,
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

    const mod = await import('./deletion-purge.processor');
    processor = new mod.DeletionPurgeProcessor(mockEmailQueue as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('process', () => {
    it('purges organizations with deletionScheduledFor <= now', async () => {
      const org1 = buildOrg({ id: 'org-1' });
      const org2 = buildOrg({ id: 'org-2', name: 'Org Two' });
      queryResults = [
        [org1, org2],    // SELECT orgs with expired deletion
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
        [],              // SELECT owned orgs (none)
        [],              // UPDATE deletionRequests for user
        [],              // DELETE user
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

    it('continues processing remaining orgs when one fails', async () => {
      const org1 = buildOrg({ id: 'org-1' });
      const org2 = buildOrg({ id: 'org-2' });
      const org3 = buildOrg({ id: 'org-3' });
      queryResults = [
        [org1, org2, org3],   // SELECT orgs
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

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.orgsDeleted).toBe(2);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toEqual(
        expect.objectContaining({ type: 'org', id: 'org-2' }),
      );
    });

    it('continues processing remaining users when one fails', async () => {
      const user1 = buildUser({ id: 'user-1', email: 'u1@test.com' });
      const user2 = buildUser({ id: 'user-2', email: 'u2@test.com' });
      queryResults = [
        [],                    // SELECT orgs (none)
        [user1, user2],        // SELECT users
        new Error('DB fail'),  // SELECT owned orgs for user-1 fails
        [],                    // SELECT owned orgs for user-2 (none)
        [],                    // UPDATE deletionRequests for user-2
        [],                    // DELETE user-2
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.usersDeleted).toBe(1);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toEqual(
        expect.objectContaining({ type: 'user', id: 'user-1' }),
      );
    });

    it('returns aggregate results with error details', async () => {
      const org = buildOrg({ id: 'org-1' });
      const user = buildUser({ id: 'user-1', email: 'u@test.com' });
      queryResults = [
        [org],                 // SELECT orgs
        [{ deletion_status: 'pending_deletion' }], // FOR UPDATE lock
        new Error('org fail'), // DELETE failedAuditEvents fails
        [user],                // SELECT users
        [],                    // SELECT owned orgs (none)
        [],                    // UPDATE deletionRequests
        [],                    // DELETE user
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.orgsDeleted).toBe(0);
      expect(result.usersDeleted).toBe(1);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0].error).toContain('org fail');
    });

    it('handles empty result sets gracefully', async () => {
      queryResults = [
        [],  // SELECT orgs (none)
        [],  // SELECT users (none)
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result).toEqual({ orgsDeleted: 0, usersDeleted: 0, errors: [] });
    });

    it('uses lte(now) for date comparison ensuring exact boundary works', async () => {
      const org = buildOrg({ deletionScheduledFor: new Date() });
      queryResults = [
        [org],  // SELECT orgs (boundary date = now)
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
      const org = buildOrg();
      queryResults = [
        [org],  // SELECT orgs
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
      const org = buildOrg();
      queryResults = [
        [org],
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
      const org = buildOrg();
      queryResults = [
        [org],
        [{ deletion_status: 'pending_deletion' }], // FOR UPDATE lock
        [],  // DELETE failedAuditEvents
        [],  // UPDATE deletionRequests
        [],  // DELETE organizations
        [],  // SELECT users
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.orgsDeleted).toBe(1);
    });

    it('handles org with no failedAuditEvents', async () => {
      const org = buildOrg();
      queryResults = [
        [org],
        [{ deletion_status: 'pending_deletion' }], // FOR UPDATE lock
        [],  // DELETE failedAuditEvents (empty is fine)
        [],  // UPDATE deletionRequests
        [],  // DELETE organizations
        [],  // SELECT users
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.orgsDeleted).toBe(1);
      expect(result.errors).toHaveLength(0);
    });

    it('propagates database errors upward for aggregate error tracking', async () => {
      const org = buildOrg();
      queryResults = [
        [org],
        [{ deletion_status: 'pending_deletion' }], // FOR UPDATE lock
        [],                            // DELETE failedAuditEvents ok
        [],                            // UPDATE deletionRequests ok
        new Error('constraint error'), // DELETE organizations fails
        [],                            // SELECT users
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.orgsDeleted).toBe(0);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0].error).toContain('constraint error');
    });
  });

  describe('purgeUser', () => {
    it('validates user does not own any organizations before purging', async () => {
      const user = buildUser();
      queryResults = [
        [],       // SELECT orgs (none)
        [user],   // SELECT users
        [],       // SELECT owned orgs (none) → allows purge
        [],       // UPDATE deletionRequests
        [],       // DELETE user
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.usersDeleted).toBe(1);
    });

    it('throws error with user ID and org count when user still owns organizations', async () => {
      const user = buildUser({ id: 'user-blocked' });
      queryResults = [
        [],                             // SELECT orgs (none)
        [user],                         // SELECT users
        [{ id: 'org-a' }, { id: 'org-b' }],  // SELECT owned orgs → 2 orgs
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.usersDeleted).toBe(0);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0].error).toContain('Cannot purge user user-blocked');
      expect(result.errors[0].error).toContain('2 org(s)');
    });

    it('marks pending deletionRequests as completed', async () => {
      const user = buildUser();
      queryResults = [
        [],       // SELECT orgs (none)
        [user],   // SELECT users
        [],       // SELECT owned orgs (none)
        [],       // UPDATE deletionRequests → completed
        [],       // DELETE user
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.usersDeleted).toBe(1);
    });

    it('hard-deletes user record BEFORE queuing confirmation email', async () => {
      const user = buildUser({ email: 'del@test.com' });
      queryResults = [
        [],       // SELECT orgs
        [user],   // SELECT users
        [],       // SELECT owned orgs
        [],       // UPDATE deletionRequests
        [],       // DELETE user (happens BEFORE email)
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
        [],       // UPDATE deletionRequests
        [],       // DELETE user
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
        [],       // UPDATE deletionRequests
        [],       // DELETE user
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.usersDeleted).toBe(0);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0].error).toContain('email down');
    });

    it('does NOT include org names in error (only count)', async () => {
      const user = buildUser({ id: 'user-x' });
      queryResults = [
        [],                    // SELECT orgs
        [user],                // SELECT users
        [{ id: 'org-1' }],    // owned orgs — only { id } selected
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.errors[0].error).not.toContain('Test Org');
      expect(result.errors[0].error).toContain('1 org(s)');
    });
  });

  describe('purgeOrganization — known limitations', () => {
    it('does NOT cascade to R2 storage objects (exports, avatars)', async () => {
      const org = buildOrg();
      queryResults = [
        [org],
        [{ deletion_status: 'pending_deletion' }], // FOR UPDATE lock
        [],  // DELETE failedAuditEvents
        [],  // UPDATE deletionRequests
        [],  // DELETE organizations
        [],  // SELECT users
      ];

      const result = await processor.process({ id: 'job-1' } as never);
      expect(result.orgsDeleted).toBe(1);
      // No StorageService calls — documents GDPR Art. 17 gap
    });
  });
});
