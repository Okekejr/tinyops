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
    organizations: { id: 'id', prHealthDegradedAt: 'prHealthDegradedAt', prHealthDegradedReason: 'prHealthDegradedReason', prHealthDegradedTargetRepo: 'prHealthDegradedTargetRepo', prHealthRecoveryAttempts: 'prHealthRecoveryAttempts', plan: 'plan', name: 'name', slug: 'slug' },
  };
});

vi.mock('drizzle-orm', () => ({
  eq: (...a: unknown[]) => a,
  and: (...a: unknown[]) => a,
  lt: (...a: unknown[]) => a,
  max: (...a: unknown[]) => a,
  isNotNull: (...a: unknown[]) => a,
  sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({ strings, values }),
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

const mockEventEmitter = {
  emit: vi.fn(),
};

const mockAuditWriter = {
  write: vi.fn().mockResolvedValue(undefined),
};

async function waitForState(
  service: PrHealthService,
  getter: () => Promise<Record<string, unknown> | null>,
  predicate: (state: Record<string, unknown>) => boolean,
  timeoutMs = 5000,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = async () => {
      const state = await getter();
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
      null as never, // redis = null (in-memory fallback)
      mockIntegrationsService as never,
      mockRulesService as never,
      mockParser as never,
      mockEventEmitter as never,
      mockAuditWriter as never,
    );
    mockIntegrationsService.fetchData.mockResolvedValue([]);
    mockRulesService.activatePack.mockResolvedValue([]);
  });

  afterEach(() => {
    service.onModuleDestroy();
    vi.useRealTimers();
  });

  describe('startSwitch', () => {
    beforeEach(() => {
      vi.spyOn(service, 'getPackStatus').mockResolvedValue({
        activated: true, rules: [], repo: 'owner/old-repo', activatedAt: new Date().toISOString(),
        monitoringStatus: 'active', degradedAt: null, degradedReason: null, recoveryAttempts: 0, lastRecoveryAt: null,
      });
    });

    it('returns immediately with { switchId, status: "running" }', async () => {
      const result = await service.startSwitch('org-1', 'owner/new-repo', 'free', 'user-1');
      expect(result).toEqual({ switchId: 'org-1', status: 'running' });
    });

    it('deduplicates — second call while running returns same switchId with targetRepo', async () => {
      await service.startSwitch('org-1', 'owner/new-repo', 'free', 'user-1');
      const second = await service.startSwitch('org-1', 'owner/another', 'free', 'user-1');
      expect(second).toMatchObject({ switchId: 'org-1', status: 'running', targetRepo: 'owner/new-repo' });
      expect(second.startedAt).toEqual(expect.any(String));
    });

    it('validates repo format', async () => {
      await expect(service.startSwitch('org-1', 'bad repo!', 'free', 'user-1')).rejects.toThrow(HttpException);
    });

    it('enforces cooldown — throws 429 on second switch within window', async () => {
      await service.startSwitch('org-1', 'owner/new-repo', 'free', 'user-1');
      await waitForState(
        service,
        () => service.getSwitchState('org-1') as Promise<Record<string, unknown> | null>,
        (s) => s.status !== 'running',
      );

      await expect(service.startSwitch('org-1', 'owner/another', 'free', 'user-1')).rejects.toThrow(HttpException);
    });

    it('tracks per-org — org A switch does not block org B', async () => {
      await service.startSwitch('org-a', 'owner/new', 'free', 'user-1');
      await waitForState(
        service,
        () => service.getSwitchState('org-a') as Promise<Record<string, unknown> | null>,
        (s) => s.status !== 'running',
      );

      await expect(service.startSwitch('org-b', 'owner/new', 'free', 'user-1')).resolves.toBeTruthy();
    });
  });

  describe('getSwitchState', () => {
    it('returns not_found when no operation exists', async () => {
      const state = await service.getSwitchState('org-1');
      expect(state.status).toBe('not_found');
    });

    it('returns current state including targetRepo during operation', async () => {
      vi.spyOn(service, 'getPackStatus').mockResolvedValue({
        activated: true, rules: [], repo: 'owner/old', activatedAt: new Date().toISOString(),
        monitoringStatus: 'active', degradedAt: null, degradedReason: null, recoveryAttempts: 0,
      });
      await service.startSwitch('org-1', 'owner/new-repo', 'free', 'user-1');
      const state = await service.getSwitchState('org-1');
      expect(state).toBeTruthy();
      expect(state.targetRepo).toBe('owner/new-repo');
      expect(state.status).toBe('running');
    });
  });

  describe('getCooldownState', () => {
    it('returns { active: false } when no cooldown', async () => {
      expect(await service.getCooldownState('org-1')).toEqual({ active: false, remainingMs: 0 });
    });

    it('returns { active: true, remainingMs } during cooldown', async () => {
      vi.spyOn(service, 'getPackStatus').mockResolvedValue({
        activated: true, rules: [], repo: 'owner/old', activatedAt: new Date().toISOString(),
        monitoringStatus: 'active', degradedAt: null, degradedReason: null, recoveryAttempts: 0,
      });
      await service.startSwitch('org-1', 'owner/new', 'free', 'user-1');
      await waitForState(
        service,
        () => service.getSwitchState('org-1') as Promise<Record<string, unknown> | null>,
        (s) => s.status !== 'running',
      );

      const cooldown = await service.getCooldownState('org-1');
      expect(cooldown.active).toBe(true);
      expect(cooldown.remainingMs).toBeGreaterThan(0);
    });
  });

  describe('executeSwitch (via startSwitch)', () => {
    beforeEach(() => {
      vi.spyOn(service, 'getPackStatus').mockResolvedValue({
        activated: true, rules: [], repo: 'owner/old-repo', activatedAt: new Date().toISOString(),
        monitoringStatus: 'active', degradedAt: null, degradedReason: null, recoveryAttempts: 0, lastRecoveryAt: null,
      });
    });

    it('completes with scan result on success', async () => {
      await service.startSwitch('org-1', 'owner/new-repo', 'free', 'user-1');
      const state = await waitForState(
        service,
        () => service.getSwitchState('org-1') as Promise<Record<string, unknown> | null>,
        (s) => s.status !== 'running',
      );
      expect(state.status).toBe('completed');
      expect(state.phase).toBe('complete');
      expect(state.result).toBeTruthy();
    });

    it('validates repo via fetchData', async () => {
      await service.startSwitch('org-1', 'owner/new-repo', 'free', 'user-1');
      await waitForState(
        service,
        () => service.getSwitchState('org-1') as Promise<Record<string, unknown> | null>,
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

      await service.startSwitch('org-1', 'owner/new-repo', 'free', 'user-1');
      await waitForState(
        service,
        () => service.getSwitchState('org-1') as Promise<Record<string, unknown> | null>,
        (s) => s.status !== 'running',
      );

      expect(callOrder[0]).toBe('deactivate');
      expect(callOrder[1]).toBe('activate');
    });

    it('fails with 404 if repo not accessible', async () => {
      mockIntegrationsService.fetchData.mockRejectedValue(new Error('HTTP 404'));

      await service.startSwitch('org-1', 'owner/bad-repo', 'free', 'user-1');
      const state = await waitForState(
        service,
        () => service.getSwitchState('org-1') as Promise<Record<string, unknown> | null>,
        (s) => s.status !== 'running',
      );

      expect(state.status).toBe('failed');
      expect(state.error).toContain('not found');
    });

    it('attempts rollback on activation failure', async () => {
      mockRulesService.activatePack
        .mockRejectedValueOnce(new Error('activation failed'))
        .mockResolvedValueOnce([]);

      await service.startSwitch('org-1', 'owner/new-repo', 'free', 'user-1');
      const state = await waitForState(
        service,
        () => service.getSwitchState('org-1') as Promise<Record<string, unknown> | null>,
        (s) => s.status !== 'running',
      );

      expect(state.status).toBe('failed');
      expect(mockRulesService.activatePack).toHaveBeenCalledTimes(2);
    });

    it('deletes cooldown on pre-scan failure so user can retry', async () => {
      mockIntegrationsService.fetchData.mockRejectedValue(new Error('404'));

      await service.startSwitch('org-1', 'owner/bad', 'free', 'user-1');
      await waitForState(
        service,
        () => service.getSwitchState('org-1') as Promise<Record<string, unknown> | null>,
        (s) => s.status !== 'running',
      );

      expect((await service.getCooldownState('org-1')).active).toBe(false);
    });

    it('returns partial result with score: null when scan fails after switch', async () => {
      mockIntegrationsService.fetchData
        .mockResolvedValueOnce([]) // repo validation
        .mockRejectedValueOnce(new Error('GitHub rate limit')); // scan PR fetch

      await service.startSwitch('org-1', 'owner/new-repo', 'free', 'user-1');
      const state = await waitForState(
        service,
        () => service.getSwitchState('org-1') as Promise<Record<string, unknown> | null>,
        (s) => s.status !== 'running',
      );

      expect(state.status).toBe('completed');
      const result = state.result as ScanResult;
      expect(result.partial).toBe(true);
      expect(result.score).toBeNull();
    });
  });

  describe('startScan', () => {
    it('returns immediately with { scanId, status: "running" }', async () => {
      const result = await service.startScan('org-1', 'owner/repo');
      expect(result).toEqual({ scanId: 'org-1', status: 'running' });
    });

    it('deduplicates — second call while running returns same scanId', async () => {
      await service.startScan('org-1', 'owner/repo');
      const second = await service.startScan('org-1', 'owner/repo');
      expect(second).toMatchObject({ scanId: 'org-1', status: 'running' });
      expect(second.startedAt).toEqual(expect.any(String));
    });
  });

  describe('getScanState', () => {
    it('returns not_found when no operation exists', async () => {
      const state = await service.getScanState('org-1');
      expect(state.status).toBe('not_found');
    });

    it('returns running state after startScan', async () => {
      await service.startScan('org-1', 'owner/repo');
      const state = await service.getScanState('org-1');
      expect(state).toBeTruthy();
      expect(state.status).toBe('running');
    });

    it('returns completed state with result after scan finishes', async () => {
      await service.startScan('org-1', 'owner/repo');
      const state = await waitForState(
        service,
        () => service.getScanState('org-1') as Promise<Record<string, unknown> | null>,
        (s) => s.status !== 'running',
      );
      expect(state.status).toBe('completed');
      expect(state.result).toBeTruthy();
    });
  });

  describe('getDegradedOrgs', () => {
    it('returns result from database query', async () => {
      const result = await service.getDegradedOrgs();

      expect(result).toEqual([]);
    });

    it('does not throw on empty result set', async () => {
      await expect(service.getDegradedOrgs()).resolves.toBeDefined();
    });
  });
});
