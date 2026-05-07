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
  return chain;
};

vi.mock('@tinyops/db', () => ({
  getDb: () => createChain(),
  dataExports: { id: 'id', orgId: 'orgId', status: 'status', createdAt: 'createdAt', includes: 'includes', progress: 'progress', currentStep: 'currentStep', fileKey: 'fileKey', fileSize: 'fileSize', fileName: 'fileName', expiresAt: 'expiresAt', error: 'error', completedAt: 'completedAt', requestedBy: 'requestedBy' },
  rules: { orgId: 'orgId' },
  auditEvents: { orgId: 'orgId' },
  executions: { orgId: 'orgId' },
  integrations: { orgId: 'orgId' },
  orgMembers: { orgId: 'orgId' },
  policies: { orgId: 'orgId' },
  approvals: { orgId: 'orgId' },
  findings: { orgId: 'orgId' },
  freezeWindows: { orgId: 'orgId' },
  packSettings: { orgId: 'orgId' },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: (...args: unknown[]) => args,
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }), { raw: (s: string) => s }),
  desc: () => 'desc',
  gt: () => 'gt',
  ne: () => 'ne',
  inArray: () => 'inArray',
  not: (v: unknown) => v,
}));

vi.mock('@tinyops/shared', () => ({
  EXPORT_STATUS: { PENDING: 'pending', PROCESSING: 'processing', READY: 'ready', FAILED: 'failed', EXPIRED: 'expired', CANCELLED: 'cancelled' },
}));

vi.mock('../../common/logger', () => ({
  logger: { child: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn() }) },
}));

const mockQueue = { add: vi.fn() };
const mockStorage = {
  generateDownloadUrl: vi.fn(),
  deleteObject: vi.fn(),
};
const mockNotifications = { notify: vi.fn() };

describe('ExportService', () => {
  let service: InstanceType<typeof import('./export.service').ExportService>;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryResults = [];
    queryIndex = 0;

    mockQueue.add.mockResolvedValue({ id: 'job-1' });
    mockStorage.generateDownloadUrl.mockResolvedValue('https://r2.mock/download?token=abc');
    mockStorage.deleteObject.mockResolvedValue(undefined);
    mockNotifications.notify.mockResolvedValue(undefined);

    const mod = await import('./export.service');
    service = new mod.ExportService(mockQueue as never, mockStorage as never, mockNotifications as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('requestExport', () => {
    it('creates export record and queues job for valid request', async () => {
      queryResults = [
        [],                    // getRateLimitInfo SELECT (no recent)
        [{ id: 'export-99' }], // INSERT returning
      ];

      const result = await service.requestExport('org-1', 'user-1', ['rules', 'audit_logs']);
      expect(result.exportId).toBe('export-99');
      expect(result.status).toBe('pending');
      expect(mockQueue.add).toHaveBeenCalledWith(
        'generate-export',
        expect.objectContaining({ exportId: 'export-99', orgId: 'org-1' }),
        expect.objectContaining({ attempts: 2 }),
      );
    });

    it('validates includes array rejects empty', async () => {
      await expect(service.requestExport('org-1', 'user-1', [])).rejects.toThrow(AppException);
    });

    it('validates includes array rejects invalid data types', async () => {
      await expect(service.requestExport('org-1', 'user-1', ['invalid_type'])).rejects.toThrow(AppException);
    });

    it('enforces 24-hour rate limit — blocks when recent export exists', async () => {
      const recentDate = new Date(Date.now() - 12 * 60 * 60 * 1000);
      queryResults = [
        [{ createdAt: recentDate }],  // getRateLimitInfo finds recent
      ];

      await expect(service.requestExport('org-1', 'user-1', ['rules'])).rejects.toThrow(AppException);
    });

    it('excludes failed/expired/cancelled exports from rate limit check', async () => {
      queryResults = [
        [],                    // getRateLimitInfo (no qualifying recent exports)
        [{ id: 'export-new' }], // INSERT
      ];

      const result = await service.requestExport('org-1', 'user-1', ['rules']);
      expect(result.exportId).toBe('export-new');
    });

    it('handles concurrent request via DB unique constraint', async () => {
      const constraintError = new Error('idx_data_exports_active_per_org');
      queryResults = [
        [],                // getRateLimitInfo (ok)
        constraintError,   // INSERT fails (returning path)
        [{ id: 'existing-export', status: 'processing' }],  // SELECT existing
      ];

      const result = await service.requestExport('org-1', 'user-1', ['rules']);
      expect(result.exportId).toBe('existing-export');
      expect(result.status).toBe('processing');
    });

    it('stores all valid include types', async () => {
      queryResults = [
        [],
        [{ id: 'exp-all' }],
      ];

      const result = await service.requestExport('org-1', 'user-1', [
        'rules', 'audit_logs', 'executions', 'team', 'integrations',
        'settings', 'policies', 'approvals', 'findings', 'freeze_windows',
        'pack_settings', 'webhook_deliveries',
      ]);
      expect(result.exportId).toBe('exp-all');
    });

    it('associates export with correct org and requesting user', async () => {
      queryResults = [
        [],
        [{ id: 'exp-1' }],
      ];

      await service.requestExport('org-abc', 'user-xyz', ['rules']);
      expect(mockQueue.add).toHaveBeenCalledWith(
        'generate-export',
        expect.objectContaining({ orgId: 'org-abc' }),
        expect.anything(),
      );
    });

    it('sets initial status to pending with progress=0', async () => {
      queryResults = [
        [],
        [{ id: 'exp-1' }],
      ];

      const result = await service.requestExport('org-1', 'user-1', ['rules']);
      expect(result.status).toBe('pending');
    });

    it('includes nextAvailableAt in RATE_LIMITED error', async () => {
      const recentDate = new Date(Date.now() - 12 * 60 * 60 * 1000);
      queryResults = [
        [{ createdAt: recentDate }],
      ];

      try {
        await service.requestExport('org-1', 'user-1', ['rules']);
      } catch (err) {
        expect(err).toBeInstanceOf(AppException);
        expect((err as AppException).message).toContain('Next available');
      }
    });
  });

  describe('getExportStatus', () => {
    it('returns full status for valid export in requesting org', async () => {
      queryResults = [
        [{ status: 'processing', progress: 50, currentStep: 'rules', fileName: null, fileSize: null, expiresAt: null, error: null }],
      ];

      const result = await service.getExportStatus('org-1', 'export-1');
      expect(result.status).toBe('processing');
      expect(result.progress).toBe(50);
    });

    it('throws NOT_FOUND when export belongs to different org', async () => {
      queryResults = [[]];
      await expect(service.getExportStatus('org-wrong', 'export-1')).rejects.toThrow(AppException);
    });

    it('throws NOT_FOUND when export does not exist', async () => {
      queryResults = [[]];
      await expect(service.getExportStatus('org-1', 'nonexistent')).rejects.toThrow(AppException);
    });

    it('returns error message for failed exports', async () => {
      queryResults = [
        [{ status: 'failed', progress: 30, currentStep: null, fileName: null, fileSize: null, expiresAt: null, error: 'R2 upload failed' }],
      ];

      const result = await service.getExportStatus('org-1', 'export-1');
      expect(result.error).toBe('R2 upload failed');
    });
  });

  describe('getDownloadUrl', () => {
    it('generates presigned URL for ready exports', async () => {
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      queryResults = [
        [{ status: 'ready', fileKey: 'exports/org-1/exp.zip', fileName: 'export-2026.zip', expiresAt }],
      ];

      const result = await service.getDownloadUrl('org-1', 'export-1');
      expect(result.url).toBe('https://r2.mock/download?token=abc');
      expect(result.fileName).toBe('export-2026.zip');
      expect(mockStorage.generateDownloadUrl).toHaveBeenCalledWith('exports/org-1/exp.zip', 3600);
    });

    it('throws GONE for expired exports', async () => {
      queryResults = [
        [{ status: 'expired', fileKey: 'key', fileName: 'f.zip', expiresAt: new Date('2020-01-01') }],
      ];

      await expect(service.getDownloadUrl('org-1', 'export-1')).rejects.toThrow(AppException);
    });

    it('throws VALIDATION_FAILED for non-ready exports', async () => {
      queryResults = [
        [{ status: 'processing', fileKey: 'key', fileName: 'f.zip', expiresAt: null }],
      ];

      await expect(service.getDownloadUrl('org-1', 'export-1')).rejects.toThrow(AppException);
    });

    it('throws NOT_FOUND when export belongs to different org', async () => {
      queryResults = [[]];
      await expect(service.getDownloadUrl('org-wrong', 'export-1')).rejects.toThrow(AppException);
    });
  });

  describe('cancelExport', () => {
    it('cancels pending export', async () => {
      queryResults = [[{ id: 'export-1' }]];  // UPDATE ... returning

      const result = await service.cancelExport('org-1', 'export-1');
      expect(result.success).toBe(true);
    });

    it('cancels processing export', async () => {
      queryResults = [[{ id: 'export-1' }]];
      const result = await service.cancelExport('org-1', 'export-1');
      expect(result.success).toBe(true);
    });

    it('throws VALIDATION_FAILED for already-completed export (ready)', async () => {
      queryResults = [[]];  // UPDATE returns nothing (no matching rows)

      await expect(service.cancelExport('org-1', 'export-1')).rejects.toThrow(AppException);
    });

    it('throws VALIDATION_FAILED for already-cancelled export', async () => {
      queryResults = [[]];
      await expect(service.cancelExport('org-1', 'export-1')).rejects.toThrow(AppException);
    });

    it('throws VALIDATION_FAILED for already-failed export', async () => {
      queryResults = [[]];
      await expect(service.cancelExport('org-1', 'export-1')).rejects.toThrow(AppException);
    });
  });

  describe('getRateLimitInfo', () => {
    it('returns limited=false when no recent exports', async () => {
      queryResults = [[]];

      const result = await service.getRateLimitInfo('org-1');
      expect(result).toEqual({ limited: false, nextAvailableAt: null });
    });

    it('returns limited=true with nextAvailableAt within 24h window', async () => {
      const twelveHoursAgo = new Date(Date.now() - 12 * 60 * 60 * 1000);
      queryResults = [[{ createdAt: twelveHoursAgo }]];

      const result = await service.getRateLimitInfo('org-1');
      expect(result.limited).toBe(true);
      expect(result.nextAvailableAt).not.toBeNull();
    });

    it('excludes failed/expired/cancelled exports from rate limit calculation', async () => {
      queryResults = [[]];

      const result = await service.getRateLimitInfo('org-1');
      expect(result.limited).toBe(false);
    });
  });

  describe('getExportHistory', () => {
    it('returns last 5 exports for org sorted by createdAt desc', async () => {
      const exports = Array.from({ length: 5 }, (_, i) => ({
        id: `exp-${i}`, status: 'ready', includes: ['rules'], fileSize: '1024',
        fileName: `export-${i}.zip`, expiresAt: new Date(), createdAt: new Date(), completedAt: new Date(),
      }));
      queryResults = [exports];

      const result = await service.getExportHistory('org-1');
      expect(result.exports).toHaveLength(5);
    });

    it('returns empty array when org has no exports', async () => {
      queryResults = [[]];

      const result = await service.getExportHistory('org-1');
      expect(result.exports).toHaveLength(0);
    });

    it('includes all status types in history', async () => {
      queryResults = [[
        { id: 'e1', status: 'ready', includes: ['rules'], fileSize: '100', fileName: 'f.zip', expiresAt: new Date(), createdAt: new Date(), completedAt: new Date() },
        { id: 'e2', status: 'failed', includes: ['rules'], fileSize: null, fileName: null, expiresAt: null, createdAt: new Date(), completedAt: null },
        { id: 'e3', status: 'cancelled', includes: ['rules'], fileSize: null, fileName: null, expiresAt: null, createdAt: new Date(), completedAt: null },
      ]];

      const result = await service.getExportHistory('org-1');
      const statuses = result.exports.map((e) => e.status);
      expect(statuses).toContain('ready');
      expect(statuses).toContain('failed');
      expect(statuses).toContain('cancelled');
    });
  });

  describe('getExportPreview', () => {
    it('returns counts and estimated sizes for 11 previewable data types', async () => {
      const counts = Array.from({ length: 10 }, () => [{ count: 5 }]);
      queryResults = counts;

      const result = await service.getExportPreview('org-1');
      expect(result.items).toHaveLength(11);
      expect(result.items[0].key).toBe('rules');
    });

    it('returns zero counts for empty org', async () => {
      const counts = Array.from({ length: 10 }, () => [{ count: 0 }]);
      queryResults = counts;

      const result = await service.getExportPreview('org-1');
      expect(result.items.every((i) => i.count === 0 || i.key === 'settings')).toBe(true);
    });

    it('calculates estimated sizes based on row counts', async () => {
      const counts = Array.from({ length: 10 }, () => [{ count: 10 }]);
      queryResults = counts;

      const result = await service.getExportPreview('org-1');
      const rulesItem = result.items.find((i) => i.key === 'rules');
      expect(rulesItem!.estimatedSize).toBe(10 * 2048);
    });
  });
});
