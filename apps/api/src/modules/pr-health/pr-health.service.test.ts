import { describe, it, expect, vi, beforeEach } from 'vitest';
import { HttpException } from '@nestjs/common';
import { PrHealthService, type ScanResult } from './pr-health.service';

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

const mockScanResult: ScanResult = {
  repo: 'owner/new-repo',
  totalPrs: 2,
  findings: [],
  score: 100,
  scannedAt: new Date().toISOString(),
  empty: false,
};

describe('PrHealthService', () => {
  let service: PrHealthService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new PrHealthService(
      mockIntegrationsService as never,
      mockRulesService as never,
      mockParser as never,
    );

    mockIntegrationsService.fetchData.mockResolvedValue([]);
    mockRulesService.activatePack.mockResolvedValue([]);
  });

  describe('switchRepo', () => {
    beforeEach(() => {
      vi.spyOn(service, 'getPackStatus').mockResolvedValue({
        activated: true,
        rules: [],
        repo: 'owner/old-repo',
        activatedAt: new Date().toISOString(),
      });
      vi.spyOn(service, 'scanRepository').mockResolvedValue(mockScanResult);
    });

    it('validates repo via fetchData with correct signature', async () => {
      await service.switchRepo('org-1', 'owner/new-repo', 'free');

      expect(mockIntegrationsService.fetchData).toHaveBeenCalledWith(
        'org-1',
        'github',
        'repo.open_issues',
        { repo: 'owner/new-repo' },
      );
    });

    it('converts fetchData error to HttpException 404', async () => {
      mockIntegrationsService.fetchData.mockRejectedValue(new Error('HTTP 404'));

      await expect(service.switchRepo('org-1', 'owner/bad-repo', 'free'))
        .rejects
        .toThrow(HttpException);

      try {
        await service.switchRepo('org-1', 'owner/bad-repo', 'free');
      } catch (e) {
        expect((e as HttpException).getStatus()).toBe(404);
        expect((e as HttpException).message).toContain('not found or not accessible');
      }
    });

    it('does not deactivate if repo validation fails', async () => {
      mockIntegrationsService.fetchData.mockRejectedValue(new Error('404'));

      await expect(service.switchRepo('org-1', 'owner/bad', 'free')).rejects.toThrow();
      expect(mockRulesService.deactivatePack).not.toHaveBeenCalled();
    });

    it('calls deactivate then activate then scan in order', async () => {
      const callOrder: string[] = [];
      mockRulesService.deactivatePack.mockImplementation(async () => { callOrder.push('deactivate'); return { deleted: 3 }; });
      mockRulesService.activatePack.mockImplementation(async () => { callOrder.push('activate'); return []; });
      vi.spyOn(service, 'scanRepository').mockImplementation(async () => { callOrder.push('scan'); return mockScanResult; });

      await service.switchRepo('org-1', 'owner/new-repo', 'free');

      expect(callOrder).toEqual(['deactivate', 'activate', 'scan']);
    });

    it('attempts rollback to previous repo on activation failure', async () => {
      mockRulesService.activatePack
        .mockRejectedValueOnce(new Error('activation failed'))
        .mockResolvedValueOnce([]);

      await expect(service.switchRepo('org-1', 'owner/new-repo', 'free')).rejects.toThrow();

      // activatePack is called through service.activatePack which wraps
      // rulesService.activatePack(orgId, PR_HEALTH_PACK_ID, liveRules, orgPlan).
      // The rollback call is the 2nd invocation — verify it was called twice.
      expect(mockRulesService.activatePack).toHaveBeenCalledTimes(2);
    });

    it('returns "restored" message when rollback succeeds', async () => {
      mockRulesService.activatePack
        .mockRejectedValueOnce(new Error('fail'))
        .mockResolvedValueOnce([]);

      try {
        await service.switchRepo('org-1', 'owner/new-repo', 'free');
      } catch (e) {
        expect((e as HttpException).message).toContain('restored');
      }
    });

    it('returns "set up monitoring again" when rollback also fails', async () => {
      mockRulesService.activatePack
        .mockRejectedValueOnce(new Error('fail'))
        .mockRejectedValueOnce(new Error('rollback fail'));

      try {
        await service.switchRepo('org-1', 'owner/new-repo', 'free');
      } catch (e) {
        expect((e as HttpException).message).toContain('set up monitoring again');
      }
    });

    it('records cooldown only after successful switch', async () => {
      await service.switchRepo('org-1', 'owner/new-repo', 'free');

      await expect(service.switchRepo('org-1', 'owner/another', 'free'))
        .rejects
        .toThrow(/wait/);
    });

    it('does not record cooldown on failure', async () => {
      mockRulesService.activatePack.mockRejectedValue(new Error('fail'));

      await expect(service.switchRepo('org-1', 'owner/new-repo', 'free')).rejects.toThrow();

      mockRulesService.activatePack.mockResolvedValue([]);
      await expect(service.switchRepo('org-1', 'owner/new-repo', 'free')).resolves.toBeDefined();
    });
  });

  describe('enforceSwitchCooldown', () => {
    it('blocks requests within cooldown window', async () => {
      vi.spyOn(service, 'getPackStatus').mockResolvedValue({
        activated: true, rules: [], repo: 'owner/repo', activatedAt: new Date().toISOString(),
      });
      vi.spyOn(service, 'scanRepository').mockResolvedValue(mockScanResult);

      await service.switchRepo('org-1', 'owner/new', 'free');

      await expect(service.switchRepo('org-1', 'owner/another', 'free'))
        .rejects
        .toThrow(HttpException);

      try {
        await service.switchRepo('org-1', 'owner/another', 'free');
      } catch (e) {
        expect((e as HttpException).getStatus()).toBe(429);
      }
    });

    it('tracks per-org (org A does not block org B)', async () => {
      vi.spyOn(service, 'getPackStatus').mockResolvedValue({
        activated: true, rules: [], repo: 'owner/repo', activatedAt: new Date().toISOString(),
      });
      vi.spyOn(service, 'scanRepository').mockResolvedValue(mockScanResult);

      await service.switchRepo('org-a', 'owner/new', 'free');

      await expect(service.switchRepo('org-b', 'owner/new', 'free')).resolves.toBeDefined();
    });
  });
});
