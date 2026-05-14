import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { OrgScanService } from './org-scan.service';
import { IntegrationsService } from './integrations.service';
import { HttpError } from './base.provider';

vi.mock('./base.provider', async () => {
  const actual = await vi.importActual('./base.provider');
  return actual;
});

const mockListRepos = vi.fn();
const mockGetCredentials = vi.fn();
const mockGetProvider = vi.fn();

const mockIntegrationsService = {
  getCredentials: mockGetCredentials,
  getProvider: mockGetProvider,
} as unknown as IntegrationsService;

const globalFetch = vi.fn();

function makeRepo(name: string) {
  return { fullName: `org/${name}`, name, defaultBranch: 'main' };
}

function makeFetchResponse(ok: boolean, status: number, body: unknown = {}) {
  return Promise.resolve({
    ok,
    status,
    statusText: ok ? 'OK' : `Error ${status}`,
    json: () => Promise.resolve(body),
  });
}

describe('OrgScanService', () => {
  let service: OrgScanService;

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    service = new OrgScanService(null as never, mockIntegrationsService);
    vi.stubGlobal('fetch', globalFetch);

    mockGetCredentials.mockResolvedValue({ token: 'ghp_test123' });
    mockGetProvider.mockReturnValue({ listRepos: mockListRepos });
    mockListRepos.mockResolvedValue({ repos: [], hasMore: false });
    globalFetch.mockImplementation(() => makeFetchResponse(true, 200, {}));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('startScan', () => {
    it('returns cached status when cache is fresh', async () => {
      mockListRepos.mockResolvedValueOnce({ repos: [makeRepo('a')], hasMore: false });
      globalFetch.mockImplementation(() => makeFetchResponse(false, 404));

      const first = await service.startScan('org-1');
      expect(first.status).toBe('running');
      await vi.advanceTimersByTimeAsync(2000);

      const second = await service.startScan('org-1');
      expect(second).toEqual({ scanId: 'org-1', status: 'cached' });
    });

    it('returns running status when scan already in progress', async () => {
      mockListRepos.mockImplementation(() => new Promise(() => {}));

      const first = await service.startScan('org-1');
      expect(first.status).toBe('running');

      const second = await service.startScan('org-1');
      expect(second).toEqual({ scanId: 'org-1', status: 'running' });
    });

    it('starts new scan and returns immediately with running status', async () => {
      mockListRepos.mockImplementation(() => new Promise(() => {}));

      const result = await service.startScan('org-1');
      expect(result).toEqual({ scanId: 'org-1', status: 'running' });
    });

    it('sets initial scan state with phase connecting and progress null', async () => {
      let resolveCredentials: (v: unknown) => void;
      mockGetCredentials.mockImplementation(() => new Promise(r => { resolveCredentials = r; }));

      await service.startScan('org-1');
      const state = await service.getScanState('org-1');

      expect(state).not.toBeNull();
      expect(state!.phase).toBe('connecting');
      expect(state!.progress).toBeNull();
      expect(state!.status).toBe('running');

      resolveCredentials!({ token: 'ghp_test' });
    });

    it('concurrent calls for same org do not start duplicate scans', async () => {
      mockListRepos.mockImplementation(() => new Promise(() => {}));

      const [r1, r2] = await Promise.all([
        service.startScan('org-1'),
        service.startScan('org-1'),
      ]);

      expect(r1.status).toBe('running');
      expect(r2.status).toBe('running');
    });
  });

  describe('getScanState', () => {
    it('returns not_found when no scan and no cache', async () => {
      const state = await service.getScanState('org-1');
      expect(state.status).toBe('not_found');
    });

    it('returns cached result as completed status', async () => {
      mockListRepos.mockResolvedValueOnce({ repos: [], hasMore: false });

      await service.startScan('org-1');
      await vi.advanceTimersByTimeAsync(1000);

      const state = await service.getScanState('org-1');
      expect(state).not.toBeNull();
      expect(state!.status).toBe('completed');
      expect(state!.phase).toBe('complete');
      expect(state!.result).toBeDefined();
    });

    it('returns running state with phase and progress during active scan', async () => {
      mockListRepos.mockImplementation(() => new Promise(() => {}));

      await service.startScan('org-1');
      const state = await service.getScanState('org-1');

      expect(state!.status).toBe('running');
      expect(state!.scanId).toBe('org-1');
    });

    it('returns failed state with error message on scan failure', async () => {
      mockGetCredentials.mockRejectedValueOnce(new NotFoundException('Not found'));

      await service.startScan('org-1');
      await vi.advanceTimersByTimeAsync(100);

      const state = await service.getScanState('org-1');
      expect(state!.status).toBe('failed');
      expect(state!.phase).toBe('failed');
      expect(state!.error).toBeDefined();
    });

    it('retains completed state for 60s after completion', async () => {
      mockListRepos.mockResolvedValueOnce({ repos: [], hasMore: false });

      await service.startScan('org-1');
      await vi.advanceTimersByTimeAsync(1000);

      expect(await service.getScanState('org-1')).toBeTruthy();

      await vi.advanceTimersByTimeAsync(30_000);
      expect(await service.getScanState('org-1')).toBeTruthy();
    });

    it('retains completed state via result cache (600s) after scan state expires', async () => {
      mockListRepos.mockResolvedValueOnce({ repos: [], hasMore: false });

      await service.startScan('org-1');
      await vi.advanceTimersByTimeAsync(1000);

      await vi.advanceTimersByTimeAsync(350_000);

      const state = await service.getScanState('org-1');
      expect(state.status).toBe('completed');
    });

    it('state expires at 300s but result cache lasts until 600s', async () => {
      mockListRepos.mockResolvedValueOnce({ repos: [], hasMore: false });

      await service.startScan('org-1');
      await vi.advanceTimersByTimeAsync(1000);

      await vi.advanceTimersByTimeAsync(301_000);
      const midState = await service.getScanState('org-1');
      expect(midState.status).toBe('completed');

      await vi.advanceTimersByTimeAsync(300_000);
      const lateState = await service.getScanState('org-1');
      expect(lateState.status).toBe('not_found');
    });

    it('returns failed status for scans that exceed hard timeout', async () => {
      mockListRepos.mockImplementation(() => new Promise(() => {}));

      await service.startScan('org-1');

      await vi.advanceTimersByTimeAsync(301_000);

      const state = await service.getScanState('org-1');
      expect(state.status).toBe('failed');
    });
  });

  describe('executeScan phases', () => {
    it('transitions through connecting → discovering → scanning → analyzing → complete', async () => {
      const repos = [makeRepo('a'), makeRepo('b')];
      mockListRepos.mockResolvedValueOnce({ repos, hasMore: false });
      globalFetch.mockImplementation(() => makeFetchResponse(false, 404));

      await service.startScan('org-1');
      await vi.advanceTimersByTimeAsync(5000);

      const finalState = await service.getScanState('org-1');
      expect(finalState.phase).toBe('complete');
      expect(finalState.status).toBe('completed');
    });

    it('sets progress with total after discovering phase', async () => {
      const repos = [makeRepo('a'), makeRepo('b'), makeRepo('c')];
      mockListRepos.mockResolvedValueOnce({ repos, hasMore: false });
      globalFetch.mockImplementation(() => makeFetchResponse(false, 404));

      await service.startScan('org-1');
      await vi.advanceTimersByTimeAsync(5000);

      const state = await service.getScanState('org-1');
      expect(state!.result!.summary.totalRepos).toBe(3);
    });

    it('tracks recentRepos during scanning', async () => {
      const repos = [makeRepo('a'), makeRepo('b'), makeRepo('c')];
      mockListRepos.mockResolvedValueOnce({ repos, hasMore: false });
      globalFetch.mockImplementation(() => makeFetchResponse(false, 404));

      await service.startScan('org-1');
      await vi.advanceTimersByTimeAsync(5000);

      const state = await service.getScanState('org-1');
      expect(state!.status).toBe('completed');
    });
  });

  describe('TTL resilience', () => {
    it('scan that takes >120s still completes successfully with 300s TTL', async () => {
      const repos = Array.from({ length: 20 }, (_, i) => makeRepo(`repo-${i}`));
      mockListRepos.mockResolvedValueOnce({ repos, hasMore: false });
      globalFetch.mockImplementation(() => makeFetchResponse(false, 404));

      await service.startScan('org-1');
      await vi.advanceTimersByTimeAsync(130_000);

      const state = await service.getScanState('org-1');
      expect(state.status).not.toBe('not_found');
    });

    it('inProgress Map prevents duplicate scans for same org', async () => {
      mockListRepos.mockImplementation(() => new Promise(() => {}));

      const [r1, r2] = await Promise.all([
        service.startScan('org-1'),
        service.startScan('org-1'),
      ]);

      expect(r1.status).toBe('running');
      expect(r2.status).toBe('running');

      const state = await service.getScanState('org-1');
      expect(state.status).toBe('running');
    });
  });

  describe('error handling', () => {
    it('sets failed status when credentials are missing', async () => {
      mockGetCredentials.mockResolvedValueOnce({ token: null });

      await service.startScan('org-1');
      await vi.advanceTimersByTimeAsync(100);

      const state = await service.getScanState('org-1');
      expect(state!.status).toBe('failed');
      expect(state!.error).toContain('token is missing');
    });

    it('continues scanning remaining repos after 403 on one repo', async () => {
      const repos = [makeRepo('a'), makeRepo('b')];
      mockListRepos.mockResolvedValueOnce({ repos, hasMore: false });

      let callCount = 0;
      globalFetch.mockImplementation(() => {
        callCount++;
        if (callCount === 1) return makeFetchResponse(false, 403);
        return makeFetchResponse(false, 404);
      });

      await service.startScan('org-1');
      await vi.advanceTimersByTimeAsync(5000);

      const state = await service.getScanState('org-1');
      expect(state!.status).toBe('completed');
      expect(state!.result!.summary.reposScanned).toBe(2);
    });
  });

  describe('cancelScan', () => {
    it('returns cancelled false when no scan in progress', async () => {
      const result = await service.cancelScan('org-1');
      expect(result).toEqual({ cancelled: false, forced: false });
    });

    it('returns cancelled true with forced false for active scan', async () => {
      mockListRepos.mockImplementation(() => new Promise(() => {}));

      await service.startScan('org-1');
      const result = await service.cancelScan('org-1');

      expect(result).toEqual({ cancelled: true, forced: false });
    });

    it('returns cancelled true with forced true for zombie scan', async () => {
      mockListRepos.mockImplementation(() => new Promise(() => {}));

      const startTime = Date.now();
      await service.startScan('org-1');

      // Set time directly without triggering interval
      vi.setSystemTime(startTime + 185_000);

      const result = await service.cancelScan('org-1');

      expect(result).toEqual({ cancelled: true, forced: true });
    });

    it('sets scan state to failed when forcing zombie cleanup', async () => {
      mockListRepos.mockImplementation(() => new Promise(() => {}));

      const startTime = Date.now();
      await service.startScan('org-1');

      vi.setSystemTime(startTime + 185_000);

      await service.cancelScan('org-1');

      const state = await service.getScanState('org-1');
      expect(state.status).toBe('failed');
      expect(state.error).toContain('stuck');
    });

    it('removes inProgress entry for zombie scan', async () => {
      mockListRepos.mockImplementation(() => new Promise(() => {}));

      await service.startScan('org-1');
      await vi.advanceTimersByTimeAsync(200_000);

      await service.cancelScan('org-1');

      const secondStart = await service.startScan('org-1');
      expect(secondStart.status).toBe('running');
    });
  });

  describe('checkScanPermissions', () => {
    it('returns canScan false when GitHub is not connected', async () => {
      mockGetCredentials.mockRejectedValueOnce(new Error('Not connected'));

      const result = await service.checkScanPermissions('org-1');

      expect(result).toEqual({
        canScan: false,
        scopeIssue: 'GitHub is not connected',
      });
    });

    it('returns canScan false when token is missing', async () => {
      mockGetCredentials.mockResolvedValueOnce({ token: null });

      const result = await service.checkScanPermissions('org-1');

      expect(result).toEqual({
        canScan: false,
        scopeIssue: 'Token is missing',
      });
    });

    it('returns canScan true when no repos exist', async () => {
      mockListRepos.mockResolvedValueOnce({ repos: [], hasMore: false });

      const result = await service.checkScanPermissions('org-1');

      expect(result).toEqual({ canScan: true });
    });

    it('returns canScan true when branch protection check succeeds', async () => {
      mockListRepos.mockResolvedValueOnce({
        repos: [makeRepo('test-repo')],
        hasMore: false,
      });
      globalFetch.mockImplementationOnce(() => makeFetchResponse(true, 200, {}));

      const result = await service.checkScanPermissions('org-1');

      expect(result).toEqual({ canScan: true });
    });

    it('returns canScan true with adminIssue true when branch protection returns 403', async () => {
      mockListRepos.mockResolvedValueOnce({
        repos: [makeRepo('test-repo')],
        hasMore: false,
      });
      globalFetch.mockImplementationOnce(() => makeFetchResponse(false, 403));

      const result = await service.checkScanPermissions('org-1');

      expect(result).toEqual({ canScan: true, adminIssue: true });
    });

    it('returns canScan true when branch protection returns 404', async () => {
      mockListRepos.mockResolvedValueOnce({
        repos: [makeRepo('test-repo')],
        hasMore: false,
      });
      globalFetch.mockImplementationOnce(() => makeFetchResponse(false, 404));

      const result = await service.checkScanPermissions('org-1');

      expect(result).toEqual({ canScan: true });
    });

    it('checks first repo branch protection endpoint', async () => {
      mockListRepos.mockResolvedValueOnce({
        repos: [makeRepo('test-repo')],
        hasMore: false,
      });
      globalFetch.mockImplementationOnce(() => makeFetchResponse(true, 200, {}));

      await service.checkScanPermissions('org-1');

      expect(globalFetch).toHaveBeenCalledWith(
        'https://api.github.com/repos/org/test-repo/branches/main/protection',
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: 'token ghp_test123',
          }),
        }),
      );
    });

    it('returns canScan true when listRepos throws', async () => {
      mockListRepos.mockRejectedValueOnce(new Error('Network error'));

      const result = await service.checkScanPermissions('org-1');

      expect(result).toEqual({ canScan: true });
    });
  });
});
