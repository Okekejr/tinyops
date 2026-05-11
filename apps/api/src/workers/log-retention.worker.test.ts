import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createDbMock, assertAllResultsConsumed } from '../test/fixtures/db-mock';

const dbMock = createDbMock();

vi.mock('@tinyops/db', () => ({
  getDb: () => dbMock.getDb(),
  executions: {
    orgId: 'orgId',
    startedAt: 'startedAt',
  },
  organizations: {
    id: 'id',
    plan: 'plan',
  },
}));

vi.mock('drizzle-orm', () => ({
  eq: (...args: unknown[]) => ({ type: 'eq', args }),
  and: (...args: unknown[]) => ({ type: 'and', args }),
  lt: (...args: unknown[]) => ({ type: 'lt', args }),
  gt: (...args: unknown[]) => ({ type: 'gt', args }),
  inArray: (...args: unknown[]) => ({ type: 'inArray', args }),
  asc: (...args: unknown[]) => ({ type: 'asc', args }),
  sql: Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => ({ strings, values }),
    { raw: (s: string) => s },
  ),
}));

const mockLogger = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

vi.mock('../common/logger', () => ({
  logger: mockLogger,
}));

describe('LogRetentionWorker', () => {
  let createLogRetentionWorker: typeof import('./log-retention.worker').createLogRetentionWorker;

  beforeEach(async () => {
    vi.clearAllMocks();
    dbMock.reset();
    const mod = await import('./log-retention.worker');
    createLogRetentionWorker = mod.createLogRetentionWorker;
  });

  it('creates worker and queue with scheduled job', async () => {
    const connection = { host: 'localhost', port: 6379 };
    const { queue, worker } = await createLogRetentionWorker(connection);

    expect(queue).toBeDefined();
    expect(worker).toBeDefined();
    expect(queue.name).toBe('log-retention');
    expect(worker.name).toBe('log-retention');

    await worker.close();
    await queue.close();
  });

  it('prunes free org executions older than 30 days', async () => {
    const connection = { host: 'localhost', port: 6379 };

    // Loop exits when deleted < 1000, so rowCount: 100 exits after first delete
    dbMock.setResults([
      [{ id: 'org-1' }, { id: 'org-2' }], // free orgs select
      { rowCount: 100 },                  // free delete (exits loop since 100 < 1000)
      [],                                 // paid orgs select (empty, skips delete loop)
    ]);

    const { worker } = await createLogRetentionWorker(connection);

    const processor = (worker as any).processFn;
    await processor();

    assertAllResultsConsumed(dbMock);
    expect(mockLogger.info).toHaveBeenCalledWith(
      { totalDeleted: 100, freeDeleted: 100, paidDeleted: 0 },
      'Pruned old execution logs',
    );

    await worker.close();
  });

  it('prunes paid org executions older than 90 days', async () => {
    const connection = { host: 'localhost', port: 6379 };

    // Loop exits when deleted < BATCH_SIZE (1000)
    // So rowCount: 50 will exit immediately after first delete
    dbMock.setResults([
      [],                     // free orgs select (empty, skips delete loop)
      [{ id: 'org-3' }],     // paid orgs select
      { rowCount: 50 },      // paid delete (exits loop since 50 < 1000)
    ]);

    const { worker } = await createLogRetentionWorker(connection);

    const processor = (worker as any).processFn;
    await processor();

    assertAllResultsConsumed(dbMock);
    expect(mockLogger.info).toHaveBeenCalledWith(
      { totalDeleted: 50, freeDeleted: 0, paidDeleted: 50 },
      'Pruned old execution logs',
    );

    await worker.close();
  });

  it('handles multiple batches of deletions for free orgs', async () => {
    const connection = { host: 'localhost', port: 6379 };

    // Loop continues while deleted === 1000 (BATCH_SIZE)
    // Exits when deleted < 1000
    dbMock.setResults([
      [{ id: 'org-1' }],      // free orgs select
      { rowCount: 1000 },     // free delete batch 1 (continues loop)
      { rowCount: 1000 },     // free delete batch 2 (continues loop)
      { rowCount: 500 },      // free delete batch 3 (exits loop since 500 < 1000)
      [],                     // paid orgs select (empty, skips delete loop)
    ]);

    const { worker } = await createLogRetentionWorker(connection);

    const processor = (worker as any).processFn;
    await processor();

    assertAllResultsConsumed(dbMock);
    expect(mockLogger.info).toHaveBeenCalledWith(
      { totalDeleted: 2500, freeDeleted: 2500, paidDeleted: 0 },
      'Pruned old execution logs',
    );

    await worker.close();
  });

  it('handles mixed free and paid org deletions', async () => {
    const connection = { host: 'localhost', port: 6379 };

    dbMock.setResults([
      [{ id: 'org-1' }],      // free orgs select
      { rowCount: 200 },      // free delete (exits loop since 200 < 1000)
      [{ id: 'org-2' }],      // paid orgs select
      { rowCount: 100 },      // paid delete (exits loop since 100 < 1000)
    ]);

    const { worker } = await createLogRetentionWorker(connection);

    const processor = (worker as any).processFn;
    await processor();

    assertAllResultsConsumed(dbMock);
    expect(mockLogger.info).toHaveBeenCalledWith(
      { totalDeleted: 300, freeDeleted: 200, paidDeleted: 100 },
      'Pruned old execution logs',
    );

    await worker.close();
  });

  it('does not log when no executions deleted', async () => {
    const connection = { host: 'localhost', port: 6379 };

    // Both free and paid org queries return empty arrays
    // No delete operations should happen
    dbMock.setResults([
      [],  // free orgs select query
      [],  // paid orgs select query
    ]);

    const { worker } = await createLogRetentionWorker(connection);

    const processor = (worker as any).processFn;
    await processor();

    assertAllResultsConsumed(dbMock);
    expect(mockLogger.info).not.toHaveBeenCalled();

    await worker.close();
  });

  it('skips free org deletion when no free orgs exist', async () => {
    const connection = { host: 'localhost', port: 6379 };

    dbMock.setResults([
      [],                 // free orgs select (empty, skips delete loop)
      [{ id: 'org-1' }],  // paid orgs select
      { rowCount: 10 },   // paid delete (exits loop since 10 < 1000)
    ]);

    const { worker } = await createLogRetentionWorker(connection);

    const processor = (worker as any).processFn;
    await processor();

    assertAllResultsConsumed(dbMock);
    expect(mockLogger.info).toHaveBeenCalledWith(
      { totalDeleted: 10, freeDeleted: 0, paidDeleted: 10 },
      'Pruned old execution logs',
    );

    await worker.close();
  });

  it('skips paid org deletion when no paid orgs exist', async () => {
    const connection = { host: 'localhost', port: 6379 };

    dbMock.setResults([
      [{ id: 'org-1' }],  // free orgs select
      { rowCount: 25 },   // free delete (exits loop since 25 < 1000)
      [],                 // paid orgs select (empty, skips delete loop)
    ]);

    const { worker } = await createLogRetentionWorker(connection);

    const processor = (worker as any).processFn;
    await processor();

    assertAllResultsConsumed(dbMock);
    expect(mockLogger.info).toHaveBeenCalledWith(
      { totalDeleted: 25, freeDeleted: 25, paidDeleted: 0 },
      'Pruned old execution logs',
    );

    await worker.close();
  });

  it('logs error when job fails', async () => {
    const connection = { host: 'localhost', port: 6379 };
    const { worker } = await createLogRetentionWorker(connection);

    const error = new Error('Database connection failed');
    const job = { id: 'job-1' };

    worker.emit('failed', job, error);

    expect(mockLogger.error).toHaveBeenCalledWith(
      { jobId: 'job-1', err: 'Database connection failed' },
      'Log retention job failed',
    );

    await worker.close();
  });
});
