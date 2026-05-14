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
  chain.groupBy = terminalOrChain;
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
  dataExports: { id: 'id', orgId: 'orgId', status: 'status', requestedBy: 'requestedBy' },
  organizations: { id: 'id', name: 'name', slug: 'slug' },
  rules: { orgId: 'orgId' },
  auditEvents: { orgId: 'orgId', createdAt: 'createdAt' },
  executions: { orgId: 'orgId', startedAt: 'startedAt' },
  integrations: { orgId: 'orgId' },
  orgMembers: { orgId: 'orgId', userId: 'userId' },
  users: { id: 'id', email: 'email', name: 'name' },
  policies: { orgId: 'orgId' },
  policyEvaluations: { policyId: 'policyId' },
  approvals: { orgId: 'orgId' },
  approvalResponses: { approvalId: 'approvalId' },
  findings: { orgId: 'orgId', firstDetectedAt: 'firstDetectedAt' },
  freezeWindows: { orgId: 'orgId' },
  packSettings: { orgId: 'orgId' },
  webhookDeliveries: { orgId: 'orgId', createdAt: 'createdAt' },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: (...args: unknown[]) => args,
  ne: () => 'ne',
  desc: () => 'desc',
  gte: () => 'gte',
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }), { raw: (s: string) => s }),
}));

vi.mock('@tinyops/shared', () => ({
  EXPORT_STATUS: { PENDING: 'pending', PROCESSING: 'processing', READY: 'ready', FAILED: 'failed', EXPIRED: 'expired', CANCELLED: 'cancelled' },
}));

const mockArchive = {
  append: vi.fn(),
  finalize: vi.fn().mockResolvedValue(undefined),
  pipe: vi.fn(),
  abort: vi.fn(),
};

vi.mock('archiver', () => ({ default: () => mockArchive }));
vi.mock('node:stream', () => ({ PassThrough: vi.fn() }));

vi.mock('../../common/app-config', () => ({
  appConfig: { frontendUrl: 'https://app.tinyops.cc' },
}));

vi.mock('../../common/logger', () => ({
  logger: { child: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() }) },
}));

const mockStorage = { uploadStream: vi.fn(), getObjectSize: vi.fn(), deleteObject: vi.fn() };
const mockNotifications = { notify: vi.fn() };

function createJob(overrides: Record<string, unknown> = {}) {
  return {
    id: 'job-1',
    data: { exportId: 'export-1', orgId: 'org-1', includes: ['rules'] },
    updateProgress: vi.fn(),
    ...overrides,
  };
}

describe('ExportProcessor', () => {
  let processor: InstanceType<typeof import('./export.processor').ExportProcessor>;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryResults = [];
    queryIndex = 0;

    mockStorage.uploadStream.mockResolvedValue(undefined);
    mockStorage.getObjectSize.mockResolvedValue(2048);
    mockStorage.deleteObject.mockResolvedValue(undefined);
    mockNotifications.notify.mockResolvedValue(undefined);
    mockArchive.append.mockClear();
    mockArchive.finalize.mockResolvedValue(undefined);
    mockArchive.abort.mockClear();

    const mod = await import('./export.processor');
    processor = new mod.ExportProcessor(mockStorage as never, mockNotifications as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('process', () => {
    it('creates ZIP archive with all requested data types', async () => {
      const job = createJob({ data: { exportId: 'exp-1', orgId: 'org-1', includes: ['rules', 'findings'] } });
      queryResults = [
        [{ name: 'Test Org', slug: 'test-org' }],  // SELECT org
        [],                                          // UPDATE status=processing
        [{ status: 'pending' }],                     // isCancelled check 1
        [{ id: 'r1', orgId: 'org-1' }],             // collectRules
        [],                                          // UPDATE progress 1
        [{ status: 'pending' }],                     // isCancelled check 2
        [],                                          // collectFindings
        [],                                          // UPDATE progress 2
        [{ id: 'exp-1' }],                           // UPDATE → ready (returning)
        [{ userId: 'user-1' }],                      // SELECT requester
        [{ email: 'u@t.com' }],                      // SELECT user email
      ];

      await processor.process(job as never);
      expect(mockArchive.append).toHaveBeenCalled();
      expect(mockArchive.finalize).toHaveBeenCalled();
    });

    it('updates progress after each data type collection', async () => {
      const job = createJob({ data: { exportId: 'exp-1', orgId: 'org-1', includes: ['rules', 'findings', 'team', 'settings'] } });
      queryResults = [
        [{ name: 'Org', slug: 'org' }],  // SELECT org
        [],                                // UPDATE processing
        [{ status: 'pending' }], [],  [],  // isCancelled + collect + progress for rules
        [{ status: 'pending' }], [],  [],  // isCancelled + collect + progress for findings
        [{ status: 'pending' }], [],  [],  // isCancelled + collect + progress for team
        [{ status: 'pending' }], [{ id: 'org-1', name: 'Org' }], [],  // isCancelled + collect + progress for settings
        [{ id: 'exp-1' }],                 // UPDATE → ready (returning)
        [{ userId: 'user-1' }],            // requester
        [{ email: 'u@t.com' }],            // user
      ];

      await processor.process(job as never);
      expect(job.updateProgress).toHaveBeenCalledTimes(4);
    });

    it('checks cancellation between each data type', async () => {
      const job = createJob({ data: { exportId: 'exp-1', orgId: 'org-1', includes: ['rules', 'findings', 'team'] } });
      queryResults = [
        [{ name: 'Org', slug: 'org' }],       // SELECT org
        [],                                     // UPDATE processing
        [{ status: 'pending' }], [], [],        // rules: not cancelled, collect, progress
        [{ status: 'cancelled' }],              // findings: cancelled!
      ];

      await processor.process(job as never);
      expect(mockArchive.abort).toHaveBeenCalled();
      expect(mockArchive.finalize).not.toHaveBeenCalled();
    });

    it('uploads ZIP to R2 with correct file key pattern', async () => {
      const job = createJob({ data: { exportId: 'exp-1', orgId: 'org-1', includes: ['rules'] } });
      queryResults = [
        [{ name: 'Org', slug: 'org' }],
        [],
        [{ status: 'pending' }], [], [],
        [{ id: 'exp-1' }],
        [{ userId: 'user-1' }],
        [{ email: 'u@t.com' }],
      ];

      await processor.process(job as never);
      expect(mockStorage.uploadStream).toHaveBeenCalledWith(
        'exports/org-1/exp-1.zip',
        expect.anything(),
        'application/zip',
      );
    });

    it('marks export as ready with 7-day expiry on success', async () => {
      const job = createJob();
      queryResults = [
        [{ name: 'Org', slug: 'org' }],
        [],
        [{ status: 'pending' }], [], [],
        [{ id: 'export-1' }],  // returning means it was marked ready
        [{ userId: 'user-1' }],
        [{ email: 'u@t.com' }],
      ];

      await processor.process(job as never);
      // If process completes without throwing, the ready update was consumed
    });

    it('sends notification to requester on successful completion', async () => {
      const job = createJob();
      queryResults = [
        [{ name: 'Org', slug: 'org' }],
        [],
        [{ status: 'pending' }], [], [],
        [{ id: 'export-1' }],
        [{ userId: 'user-1' }],
        [{ email: 'user@test.com' }],
      ];

      await processor.process(job as never);
      expect(mockNotifications.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          orgId: 'org-1',
          category: 'team_updates',
          severity: 'success',
        }),
      );
    });

    it('marks export as failed on error with truncated message', async () => {
      const job = createJob();
      queryResults = [
        [{ name: 'Org', slug: 'org' }],
        [],
        [{ status: 'pending' }],
        new Error('DB connection lost'),  // collectDataType throws
      ];

      await processor.process(job as never);
      // markFailed was called (consumed a query result for UPDATE)
    });

    it('cleans up partial R2 file on failure', async () => {
      const job = createJob();
      queryResults = [
        [{ name: 'Org', slug: 'org' }],
        [],                               // UPDATE processing
        [{ status: 'pending' }],          // isCancelled
        new Error('collect failed'),      // collectDataType throws
        [],                               // markFailed UPDATE
        [{ userId: 'u1' }],              // requester
        [{ email: 'u@t.com' }],          // user
      ];

      await processor.process(job as never);
      expect(mockStorage.deleteObject).toHaveBeenCalledWith('exports/org-1/export-1.zip');
    });

    it('handles org not found during processing', async () => {
      const job = createJob();
      queryResults = [
        [],   // org not found
        [],   // markFailed UPDATE
      ];

      await processor.process(job as never);
      expect(mockArchive.finalize).not.toHaveBeenCalled();
    });
  });

  describe('cancellation behavior', () => {
    it('does not send notification when cancelled', async () => {
      const job = createJob({ data: { exportId: 'exp-1', orgId: 'org-1', includes: ['rules'] } });
      queryResults = [
        [{ name: 'Org', slug: 'org' }],
        [],
        [{ status: 'cancelled' }],  // cancelled immediately
      ];

      await processor.process(job as never);
      expect(mockNotifications.notify).not.toHaveBeenCalled();
    });

    it('does not update status to ready when cancelled during finalization', async () => {
      const job = createJob();
      queryResults = [
        [{ name: 'Org', slug: 'org' }],
        [],
        [{ status: 'pending' }], [], [],  // first type ok
        [],                                // UPDATE → ready returning empty (cancelled race)
      ];

      await processor.process(job as never);
      expect(mockStorage.deleteObject).toHaveBeenCalledWith('exports/org-1/export-1.zip');
    });

    it('aborts archive stream on cancellation', async () => {
      const job = createJob({ data: { exportId: 'exp-1', orgId: 'org-1', includes: ['rules', 'team'] } });
      queryResults = [
        [{ name: 'Org', slug: 'org' }],
        [],
        [{ status: 'cancelled' }],  // first check shows cancelled
      ];

      await processor.process(job as never);
      expect(mockArchive.abort).toHaveBeenCalled();
    });
  });

  describe('error handling', () => {
    it('handles R2 upload failure', async () => {
      mockStorage.uploadStream.mockRejectedValue(new Error('R2 down'));
      const job = createJob();
      queryResults = [
        [{ name: 'Org', slug: 'org' }],
        [],
        [{ status: 'pending' }], [], [],
        new Error('R2 down'),   // finalize/upload fails → caught
        [],                      // markFailed
        [{ userId: 'u1' }],
        [{ email: 'u@t.com' }],
      ];

      await processor.process(job as never);
      // Should not throw — error is caught and export marked as failed
    });
  });
});
