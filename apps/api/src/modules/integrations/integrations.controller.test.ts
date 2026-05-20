import { describe, it, expect, vi, beforeEach } from 'vitest';
import { IntegrationsController } from './integrations.controller';
import { AppException } from '../../common/app-exception';
import { ParseProviderPipe } from './pipes/parse-provider.pipe';

const mockIntegrationsService = {
  connect: vi.fn().mockResolvedValue({ _username: 'testuser' }),
  listRepos: vi.fn().mockResolvedValue({ repos: [], hasMore: false }),
  listByOrg: vi.fn(),
  getChecks: vi.fn(),
  getActions: vi.fn(),
  checkHealth: vi.fn(),
  verifyConnection: vi.fn(),
  disconnect: vi.fn(),
  getDependencyCount: vi.fn(),
};

const mockOrgScanService = {
  startScan: vi.fn(),
  checkScanPermissions: vi.fn(),
  getScanState: vi.fn(),
  invalidateCache: vi.fn(),
  getLastScanTime: vi.fn(),
};

const mockReq = { user: { orgId: 'org-1', userId: 'user-1' } } as never;

describe('IntegrationsController', () => {
  let controller: IntegrationsController;

  beforeEach(() => {
    vi.clearAllMocks();
    controller = new IntegrationsController(
      mockIntegrationsService as never,
      mockOrgScanService as never,
    );
  });

  describe('connect', () => {
    it('accepts valid GitHub token', async () => {
      await controller.connect(mockReq, 'github', { token: 'ghp_abc123' });
      expect(mockIntegrationsService.connect).toHaveBeenCalledWith('org-1', 'github', expect.objectContaining({ token: 'ghp_abc123' }), 'user-1');
    });

    it('rejects unknown provider via ParseProviderPipe', () => {
      const pipe = new ParseProviderPipe();
      expect(() => pipe.transform('unknown')).toThrow(AppException);
    });

    it('rejects empty credentials', async () => {
      await expect(controller.connect(mockReq, 'github', {})).rejects.toThrow(AppException);
    });

    it('preserves unknown credential fields via passthrough', async () => {
      await controller.connect(mockReq, 'slack', { botToken: 'xoxb-123', channel: '#general' });
      const passedCreds = mockIntegrationsService.connect.mock.calls[0][2];
      expect(passedCreds).toHaveProperty('channel', '#general');
    });
  });

  describe('listRepos', () => {
    it('passes parsed pagination to service', async () => {
      await controller.listRepos(mockReq, 'github', '2', '50', undefined);
      expect(mockIntegrationsService.listRepos).toHaveBeenCalledWith('org-1', 'github', { page: 2, perPage: 50, search: undefined });
    });

    it('falls back to defaults for invalid page', async () => {
      await controller.listRepos(mockReq, 'github', 'abc', undefined, undefined);
      expect(mockIntegrationsService.listRepos).toHaveBeenCalledWith('org-1', 'github', { page: 1, perPage: 30, search: undefined });
    });

    it('falls back perPage for values over max', async () => {
      await controller.listRepos(mockReq, 'github', undefined, '200', undefined);
      expect(mockIntegrationsService.listRepos).toHaveBeenCalledWith('org-1', 'github', { page: 1, perPage: 30, search: undefined });
    });
  });
});
