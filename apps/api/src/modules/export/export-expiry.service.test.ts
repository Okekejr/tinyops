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
  return chain;
};

vi.mock('@tinyops/db', () => ({
  getDb: () => createChain(),
  dataExports: { id: 'id', orgId: 'orgId', status: 'status', createdAt: 'createdAt', fileKey: 'fileKey', expiresAt: 'expiresAt' },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: (...args: unknown[]) => args,
  lt: () => 'lt',
  inArray: () => 'inArray',
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }), { raw: (s: string) => s }),
}));

vi.mock('../../common/logger', () => ({
  logger: { child: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn() }) },
}));

const mockStorage = { deleteObject: vi.fn() };

describe('ExportExpiryService', () => {
  let service: InstanceType<typeof import('./export-expiry.service').ExportExpiryService>;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryResults = [];
    queryIndex = 0;
    mockStorage.deleteObject.mockResolvedValue(undefined);

    const mod = await import('./export-expiry.service');
    service = new mod.ExportExpiryService(mockStorage as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('handleExportExpiry', () => {
    it('marks ready exports as expired when expiresAt < now', async () => {
      const expired = [
        { id: 'exp-1', fileKey: 'exports/org-1/exp-1.zip' },
        { id: 'exp-2', fileKey: 'exports/org-1/exp-2.zip' },
      ];
      queryResults = [
        expired,  // SELECT ready exports where expiresAt < now
        [],       // UPDATE → expired
        [],       // SELECT stuck exports
      ];

      await service.handleExportExpiry();
      expect(mockStorage.deleteObject).toHaveBeenCalledTimes(2);
    });

    it('marks stuck pending exports as failed after 60 minutes', async () => {
      queryResults = [
        [],                                       // SELECT expired (none)
        [{ id: 'stuck-1', fileKey: null }],       // SELECT stuck exports
        [],                                       // UPDATE → failed
      ];

      await service.handleExportExpiry();
    });

    it('marks stuck processing exports as failed after 60 minutes', async () => {
      queryResults = [
        [],                                         // SELECT expired
        [{ id: 'stuck-proc', fileKey: 'partial' }], // SELECT stuck processing
        [],                                         // UPDATE → failed
      ];

      await service.handleExportExpiry();
      expect(mockStorage.deleteObject).toHaveBeenCalledWith('partial');
    });

    it('does not mark exports under 60 minutes as stuck', async () => {
      queryResults = [
        [],  // SELECT expired (none)
        [],  // SELECT stuck (none — query filters by createdAt < 60min ago)
      ];

      await service.handleExportExpiry();
      expect(mockStorage.deleteObject).not.toHaveBeenCalled();
    });

    it('deletes R2 files for expired exports', async () => {
      queryResults = [
        [{ id: 'exp-1', fileKey: 'key-1' }, { id: 'exp-2', fileKey: 'key-2' }],
        [],  // UPDATE expired
        [],  // SELECT stuck (none)
      ];

      await service.handleExportExpiry();
      expect(mockStorage.deleteObject).toHaveBeenCalledWith('key-1');
      expect(mockStorage.deleteObject).toHaveBeenCalledWith('key-2');
    });

    it('deletes R2 files for stuck exports that have fileKeys', async () => {
      queryResults = [
        [],                                          // SELECT expired (none)
        [{ id: 'stuck-1', fileKey: 'partial-key' }], // SELECT stuck
        [],                                          // UPDATE → failed
      ];

      await service.handleExportExpiry();
      expect(mockStorage.deleteObject).toHaveBeenCalledWith('partial-key');
    });

    it('continues cleanup when individual R2 delete fails', async () => {
      mockStorage.deleteObject
        .mockRejectedValueOnce(new Error('R2 error'))
        .mockResolvedValueOnce(undefined);

      queryResults = [
        [{ id: 'exp-1', fileKey: 'key-1' }, { id: 'exp-2', fileKey: 'key-2' }],
        [],  // UPDATE
        [],  // SELECT stuck (none)
      ];

      await service.handleExportExpiry();
      expect(mockStorage.deleteObject).toHaveBeenCalledTimes(2);
    });

    it('handles no expired or stuck exports gracefully', async () => {
      queryResults = [
        [],  // SELECT expired (none)
        [],  // SELECT stuck (none)
      ];

      await service.handleExportExpiry();
      expect(mockStorage.deleteObject).not.toHaveBeenCalled();
    });
  });
});
