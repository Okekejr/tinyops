import { describe, it, expect, vi, beforeEach } from 'vitest';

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
  chain.insert = terminalOrChain;
  chain.values = terminalOrChain;
  chain.update = terminalOrChain;
  chain.set = terminalOrChain;
  chain.delete = terminalOrChain;
  chain.limit = terminalOrChain;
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
  organizations: { id: 'id', ownerId: 'ownerId', deletionStatus: 'deletionStatus', deletionScheduledFor: 'deletionScheduledFor' },
  users: { id: 'id', email: 'email', name: 'name', deletionStatus: 'deletionStatus', deletionScheduledFor: 'deletionScheduledFor', deletionRequestedAt: 'deletionRequestedAt' },
  failedAuditEvents: { orgId: 'orgId' },
  deletionRequests: { entityId: 'entityId', entityType: 'entityType', status: 'status' },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
  lte: () => 'lte',
}));

vi.mock('../../common/app-config', () => ({
  appConfig: { frontendUrl: 'https://app.tinyops.cc' },
}));

vi.mock('../../common/logger', () => ({
  logger: { child: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn() }) },
}));

vi.mock('@nestjs/bullmq', () => ({
  Processor: () => () => undefined,
  WorkerHost: class {},
}));

vi.mock('bullmq', () => ({
  Job: class {},
}));

const mockEmailQueue = {
  queueEmail: vi.fn(),
};

describe('DeletionPurgeProcessor', () => {
  let processor: InstanceType<typeof import('./deletion-purge.processor').DeletionPurgeProcessor>;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryResults = [];
    queryIndex = 0;
    mockEmailQueue.queueEmail.mockResolvedValue(true);

    const mod = await import('./deletion-purge.processor');
    processor = new mod.DeletionPurgeProcessor(mockEmailQueue as never);
  });

  describe('process (batch)', () => {
    it('finds and purges all expired entities', async () => {
      const org = { id: 'org-1', name: 'Dead Org', ownerId: 'user-1', deletionStatus: 'pending_deletion' };
      queryResults = [
        [org],           // expired orgs query
        [],              // delete failed audit events
        [],              // update deletion requests
        [{ email: 'owner@test.com', name: 'Owner' }], // owner lookup
        [],              // delete org
        // queueEmail is fire-and-forget
        [],              // expired users query (none)
      ];

      const result = await processor.process({} as never);
      expect(result.orgsDeleted).toBe(1);
      expect(result.usersDeleted).toBe(0);
      expect(result.errors).toHaveLength(0);
    });
  });

  describe('purgeOrganization', () => {
    it('happy path: deletes audit events, marks request completed, sends email, deletes org', async () => {
      const org = { id: 'org-1', name: 'Test Org', ownerId: 'user-1', deletionStatus: 'pending_deletion' };
      queryResults = [
        [org],           // expired orgs
        [],              // delete failed audit events
        [],              // update deletion requests
        [{ email: 'owner@test.com', name: 'Owner' }], // owner lookup
        [],              // delete org
        [],              // expired users (none)
      ];

      const result = await processor.process({} as never);
      expect(result.orgsDeleted).toBe(1);
      expect(mockEmailQueue.queueEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'owner@test.com',
          templateId: 'org-deletion-complete',
          data: expect.objectContaining({ orgName: 'Test Org', ownerName: 'Owner' }),
        }),
      );
    });

    it('owner email fails: org still deleted (fire-and-forget)', async () => {
      mockEmailQueue.queueEmail.mockRejectedValueOnce(new Error('SMTP down'));
      const org = { id: 'org-1', name: 'Test Org', ownerId: 'user-1', deletionStatus: 'pending_deletion' };
      queryResults = [
        [org],           // expired orgs
        [],              // delete failed audit events
        [],              // update deletion requests
        [{ email: 'owner@test.com', name: 'Owner' }], // owner lookup
        [],              // delete org
        [],              // expired users (none)
      ];

      const result = await processor.process({} as never);
      expect(result.orgsDeleted).toBe(1);
      expect(result.errors).toHaveLength(0);
    });
  });

  describe('purgeUser', () => {
    it('prevents deletion if user owns orgs', async () => {
      const user = { id: 'user-1', email: 'user@test.com', deletionStatus: 'pending_deletion', deletionRequestedAt: new Date() };
      queryResults = [
        [],              // expired orgs (none)
        [user],          // expired users
        [{ id: 'org-1' }], // owned orgs check — user owns an org
      ];

      const result = await processor.process({} as never);
      expect(result.usersDeleted).toBe(0);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0].error).toContain('still owns');
    });
  });
});
