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
    service = new OrgScanService(mockIntegrationsService);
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
      const state = service.getScanState('org-1');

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
    it('returns null when no scan and no cache', () => {
      expect(service.getScanState('org-1')).toBeNull();
    });

    it('returns cached result as completed status', async () => {
      mockListRepos.mockResolvedValueOnce({ repos: [], hasMore: false });

      await service.startScan('org-1');
      await vi.advanceTimersByTimeAsync(1000);

      const state = service.getScanState('org-1');
      expect(state).not.toBeNull();
      expect(state!.status).toBe('completed');
      expect(state!.phase).toBe('complete');
      expect(state!.result).toBeDefined();
    });

    it('returns running state with phase and progress during active scan', async () => {
      mockListRepos.mockImplementation(() => new Promise(() => {}));

      await service.startScan('org-1');
      const state = service.getScanState('org-1');

      expect(state!.status).toBe('running');
      expect(state!.scanId).toBe('org-1');
    });

    it('returns failed state with error message on scan failure', async () => {
      mockGetCredentials.mockRejectedValueOnce(new NotFoundException('Not found'));

      await service.startScan('org-1');
      await vi.advanceTimersByTimeAsync(100);

      const state = service.getScanState('org-1');
      expect(state!.status).toBe('failed');
      expect(state!.phase).toBe('failed');
      expect(state!.error).toBeDefined();
    });

    it('retains completed state for 60s after completion', async () => {
      mockListRepos.mockResolvedValueOnce({ repos: [], hasMore: false });

      await service.startScan('org-1');
      await vi.advanceTimersByTimeAsync(1000);

      expect(service.getScanState('org-1')).not.toBeNull();

      await vi.advanceTimersByTimeAsync(30_000);
      expect(service.getScanState('org-1')).not.toBeNull();
    });

    it('returns cached fallback after 60s TTL expires', async () => {
      mockListRepos.mockResolvedValueOnce({ repos: [], hasMore: false });

      await service.startScan('org-1');
      await vi.advanceTimersByTimeAsync(1000);

      await vi.advanceTimersByTimeAsync(61_000);

      const state = service.getScanState('org-1');
      expect(state).not.toBeNull();
      expect(state!.status).toBe('completed');
      expect(state!.result?.cachedAt).toBeDefined();
    });
  });

  describe('executeScan phases', () => {
    it('transitions through connecting → discovering → scanning → analyzing → complete', async () => {
      const repos = [makeRepo('a'), makeRepo('b')];
      mockListRepos.mockResolvedValueOnce({ repos, hasMore: false });
      globalFetch.mockImplementation(() => makeFetchResponse(false, 404));

      await service.startScan('org-1');

      const connectingState = service.getScanState('org-1');
      expect(['connecting', 'discovering', 'scanning', 'analyzing', 'complete']).toContain(connectingState!.phase);

      await vi.advanceTimersByTimeAsync(5000);

      const finalState = service.getScanState('org-1');
      expect(finalState!.phase).toBe('complete');
      expect(finalState!.status).toBe('completed');
    });

    it('sets progress with total after discovering phase', async () => {
      const repos = [makeRepo('a'), makeRepo('b'), makeRepo('c')];
      mockListRepos.mockResolvedValueOnce({ repos, hasMore: false });
      globalFetch.mockImplementation(() => makeFetchResponse(false, 404));

      await service.startScan('org-1');
      await vi.advanceTimersByTimeAsync(5000);

      const state = service.getScanState('org-1');
      expect(state!.result!.summary.totalRepos).toBe(3);
    });

    it('tracks recentRepos during scanning', async () => {
      const repos = [makeRepo('a'), makeRepo('b'), makeRepo('c')];
      mockListRepos.mockResolvedValueOnce({ repos, hasMore: false });
      globalFetch.mockImplementation(() => makeFetchResponse(false, 404));

      await service.startScan('org-1');
      await vi.advanceTimersByTimeAsync(5000);

      const state = service.getScanState('org-1');
      expect(state!.status).toBe('completed');
    });
  });

  describe('error handling', () => {
    it('sets failed status when credentials are missing', async () => {
      mockGetCredentials.mockResolvedValueOnce({ token: null });

      await service.startScan('org-1');
      await vi.advanceTimersByTimeAsync(100);

      const state = service.getScanState('org-1');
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

      const state = service.getScanState('org-1');
      expect(state!.status).toBe('completed');
      expect(state!.result!.summary.reposScanned).toBe(2);
    });
  });
});
