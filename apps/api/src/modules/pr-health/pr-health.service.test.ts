import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { HttpException } from '@nestjs/common';
import type { ScanResult } from '@tinyops/shared';
import { PrHealthService } from './pr-health.service';

vi.mock('@tinyops/db', () => {
  const chain = () => {
    const handler: ProxyHandler<() => void> = {
      get: (_t, prop) => {
        if (prop === 'then') return (resolve: (v: unknown) => void) => Promise.resolve([]).then(resolve);
        return () => new Proxy(() => {}, handler);
      },
      apply: () => new Proxy(() => {}, handler),
    };
    return new Proxy(() => {}, handler);
  };
  return {
    getDb: () => ({ select: chain, insert: chain, update: chain }),
    findings: { orgId: 'orgId', repo: 'repo', prNumber: 'prNumber', rule: 'rule', status: 'status', id: 'id', lastSeenAt: 'lastSeenAt' },
    rules: { orgId: 'orgId', packId: 'packId', conditionConfig: 'conditionConfig', createdAt: 'createdAt' },
  };
});

vi.mock('drizzle-orm', () => ({
  eq: (...a: unknown[]) => a,
  and: (...a: unknown[]) => a,
  lt: (...a: unknown[]) => a,
}));

const mockIntegrationsService = {
  fetchData: vi.fn(),
};

const mockRulesService = {
  activatePack: vi.fn(),
  deactivatePack: vi.fn().mockResolvedValue({ deleted: 3 }),
};

const mockParser = {
  parseOne: vi.fn(),
};

function waitForState(
  service: PrHealthService,
  getter: () => Record<string, unknown> | null,
  predicate: (state: Record<string, unknown>) => boolean,
  timeoutMs = 5000,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      const state = getter();
      if (state && predicate(state)) { resolve(state); return; }
      if (Date.now() - start > timeoutMs) { reject(new Error('waitForState timed out')); return; }
      setTimeout(check, 50);
    };
    check();
  });
}

describe('PrHealthService', () => {
  let service: PrHealthService;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    service = new PrHealthService(
      mockIntegrationsService as never,
      mockRulesService as never,
      mockParser as never,
    );
    mockIntegrationsService.fetchData.mockResolvedValue([]);
    mockRulesService.activatePack.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('startSwitch', () => {
    beforeEach(() => {
      vi.spyOn(service, 'getPackStatus').mockResolvedValue({
        activated: true, rules: [], repo: 'owner/old-repo', activatedAt: new Date().toISOString(),
      });
    });

    it('returns immediately with { switchId, status: "running" }', () => {
      const result = service.startSwitch('org-1', 'owner/new-repo', 'free');
      expect(result).toEqual({ switchId: 'org-1', status: 'running' });
    });

    it('deduplicates — second call while running returns same switchId', () => {
      service.startSwitch('org-1', 'owner/new-repo', 'free');
      const second = service.startSwitch('org-1', 'owner/another', 'free');
      expect(second).toEqual({ switchId: 'org-1', status: 'running' });
    });

    it('validates repo format', () => {
      expect(() => service.startSwitch('org-1', 'bad repo!', 'free')).toThrow(HttpException);
    });

    it('enforces cooldown — throws 429 on second switch within window', async () => {
      service.startSwitch('org-1', 'owner/new-repo', 'free');
      await waitForState(
        service,
        () => service.getSwitchState('org-1') as Record<string, unknown> | null,
        (s) => s.status !== 'running',
      );

      expect(() => service.startSwitch('org-1', 'owner/another', 'free')).toThrow(HttpException);
      try {
        service.startSwitch('org-1', 'owner/another', 'free');
      } catch (e) {
        expect((e as HttpException).getStatus()).toBe(429);
      }
    });

    it('tracks per-org — org A switch does not block org B', async () => {
      service.startSwitch('org-a', 'owner/new', 'free');
      await waitForState(
        service,
        () => service.getSwitchState('org-a') as Record<string, unknown> | null,
        (s) => s.status !== 'running',
      );

      expect(() => service.startSwitch('org-b', 'owner/new', 'free')).not.toThrow();
    });
  });

  describe('getSwitchState', () => {
    it('returns null when no operation exists', () => {
      expect(service.getSwitchState('org-1')).toBeNull();
    });

    it('returns current state including targetRepo during operation', () => {
      vi.spyOn(service, 'getPackStatus').mockResolvedValue({
        activated: true, rules: [], repo: 'owner/old', activatedAt: new Date().toISOString(),
      });
      service.startSwitch('org-1', 'owner/new-repo', 'free');
      const state = service.getSwitchState('org-1');
      expect(state).toBeTruthy();
      expect(state!.targetRepo).toBe('owner/new-repo');
      expect(state!.status).toBe('running');
    });
  });

  describe('getCooldownState', () => {
    it('returns { active: false } when no cooldown', () => {
      expect(service.getCooldownState('org-1')).toEqual({ active: false, remainingMs: 0 });
    });

    it('returns { active: true, remainingMs } during cooldown', async () => {
      vi.spyOn(service, 'getPackStatus').mockResolvedValue({
        activated: true, rules: [], repo: 'owner/old', activatedAt: new Date().toISOString(),
      });
      service.startSwitch('org-1', 'owner/new', 'free');
      await waitForState(
        service,
        () => service.getSwitchState('org-1') as Record<string, unknown> | null,
        (s) => s.status !== 'running',
      );

      const cooldown = service.getCooldownState('org-1');
      expect(cooldown.active).toBe(true);
      expect(cooldown.remainingMs).toBeGreaterThan(0);
    });
  });

  describe('executeSwitch (via startSwitch)', () => {
    beforeEach(() => {
      vi.spyOn(service, 'getPackStatus').mockResolvedValue({
        activated: true, rules: [], repo: 'owner/old-repo', activatedAt: new Date().toISOString(),
      });
    });

    it('completes with scan result on success', async () => {
      service.startSwitch('org-1', 'owner/new-repo', 'free');
      const state = await waitForState(
        service,
        () => service.getSwitchState('org-1') as Record<string, unknown> | null,
        (s) => s.status !== 'running',
      );
      expect(state.status).toBe('completed');
      expect(state.phase).toBe('complete');
      expect(state.result).toBeTruthy();
    });

    it('validates repo via fetchData', async () => {
      service.startSwitch('org-1', 'owner/new-repo', 'free');
      await waitForState(
        service,
        () => service.getSwitchState('org-1') as Record<string, unknown> | null,
        (s) => s.status !== 'running',
      );

      expect(mockIntegrationsService.fetchData).toHaveBeenCalledWith(
        'org-1', 'github', 'repo.open_issues', { repo: 'owner/new-repo' },
      );
    });

    it('calls deactivate then activate in order', async () => {
      const callOrder: string[] = [];
      mockRulesService.deactivatePack.mockImplementation(async () => { callOrder.push('deactivate'); return { deleted: 3 }; });
      mockRulesService.activatePack.mockImplementation(async () => { callOrder.push('activate'); return []; });

      service.startSwitch('org-1', 'owner/new-repo', 'free');
      await waitForState(
        service,
        () => service.getSwitchState('org-1') as Record<string, unknown> | null,
        (s) => s.status !== 'running',
      );

      expect(callOrder[0]).toBe('deactivate');
      expect(callOrder[1]).toBe('activate');
    });

    it('fails with 404 if repo not accessible', async () => {
      mockIntegrationsService.fetchData.mockRejectedValue(new Error('HTTP 404'));

      service.startSwitch('org-1', 'owner/bad-repo', 'free');
      const state = await waitForState(
        service,
        () => service.getSwitchState('org-1') as Record<string, unknown> | null,
        (s) => s.status !== 'running',
      );

      expect(state.status).toBe('failed');
      expect(state.error).toContain('not found');
    });

    it('attempts rollback on activation failure', async () => {
      mockRulesService.activatePack
        .mockRejectedValueOnce(new Error('activation failed'))
        .mockResolvedValueOnce([]);

      service.startSwitch('org-1', 'owner/new-repo', 'free');
      const state = await waitForState(
        service,
        () => service.getSwitchState('org-1') as Record<string, unknown> | null,
        (s) => s.status !== 'running',
      );

      expect(state.status).toBe('failed');
      expect(mockRulesService.activatePack).toHaveBeenCalledTimes(2);
    });

    it('deletes cooldown on pre-scan failure so user can retry', async () => {
      mockIntegrationsService.fetchData.mockRejectedValue(new Error('404'));

      service.startSwitch('org-1', 'owner/bad', 'free');
      await waitForState(
        service,
        () => service.getSwitchState('org-1') as Record<string, unknown> | null,
        (s) => s.status !== 'running',
      );

      expect(service.getCooldownState('org-1').active).toBe(false);
    });

    it('returns partial result with score: null when scan fails after switch', async () => {
      mockIntegrationsService.fetchData
        .mockResolvedValueOnce([]) // repo validation
        .mockRejectedValueOnce(new Error('GitHub rate limit')); // scan PR fetch

      service.startSwitch('org-1', 'owner/new-repo', 'free');
      const state = await waitForState(
        service,
        () => service.getSwitchState('org-1') as Record<string, unknown> | null,
        (s) => s.status !== 'running',
      );

      expect(state.status).toBe('completed');
      const result = state.result as ScanResult;
      expect(result.partial).toBe(true);
      expect(result.score).toBeNull();
    });
  });

  describe('startScan', () => {
    it('returns immediately with { scanId, status: "running" }', () => {
      const result = service.startScan('org-1', 'owner/repo');
      expect(result).toEqual({ scanId: 'org-1', status: 'running' });
    });

    it('deduplicates — second call while running returns same scanId', () => {
      service.startScan('org-1', 'owner/repo');
      const second = service.startScan('org-1', 'owner/repo');
      expect(second).toEqual({ scanId: 'org-1', status: 'running' });
    });
  });

  describe('getScanState', () => {
    it('returns null when no operation exists', () => {
      expect(service.getScanState('org-1')).toBeNull();
    });

    it('returns running state after startScan', () => {
      service.startScan('org-1', 'owner/repo');
      const state = service.getScanState('org-1');
      expect(state).toBeTruthy();
      expect(state!.status).toBe('running');
      // Phase may advance to 'fetching_prs' immediately since mocked fetchData resolves synchronously
      expect(['connecting', 'fetching_prs']).toContain(state!.phase);
    });

    it('returns completed state with result after scan finishes', async () => {
      service.startScan('org-1', 'owner/repo');
      const state = await waitForState(
        service,
        () => service.getScanState('org-1') as Record<string, unknown> | null,
        (s) => s.status !== 'running',
      );
      expect(state.status).toBe('completed');
      expect(state.result).toBeTruthy();
    });
  });
});
