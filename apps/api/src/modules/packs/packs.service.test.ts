import { describe, it, expect, vi, beforeEach } from 'vitest';
import { HttpException } from '@nestjs/common';
import { AppException } from '../../common/app-exception';
import { PacksService } from './packs.service';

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
    getDb: () => ({ select: chain, insert: chain, update: chain, delete: chain }),
    rules: { orgId: 'orgId', packId: 'packId', id: 'id', enabled: 'enabled', createdAt: 'createdAt' },
  };
});

vi.mock('drizzle-orm', () => ({
  eq: (...a: unknown[]) => a,
  and: (...a: unknown[]) => a,
  desc: (...a: unknown[]) => a,
  isNotNull: (...a: unknown[]) => a,
}));

const mockRulesService = {
  activatePack: vi.fn(),
  deactivatePack: vi.fn().mockResolvedValue({ deleted: 1 }),
};

const mockIntegrationsService = {
  listByOrg: vi.fn(),
};

describe('PacksService', () => {
  let service: PacksService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new PacksService(
      mockRulesService as never,
      mockIntegrationsService as never,
    );
    mockIntegrationsService.listByOrg.mockResolvedValue([]);
    mockRulesService.activatePack.mockResolvedValue([]);
  });

  describe('listPacks', () => {
    it('returns all 3 packs from the registry', async () => {
      const packs = await service.listPacks('org-1');
      expect(packs).toHaveLength(3);
      expect(packs.map((p) => p.id)).toEqual(
        expect.arrayContaining(['pr-health', 'cost-guard', 'deploy-safety']),
      );
    });

    it('marks packs as not activated when no rules exist', async () => {
      const packs = await service.listPacks('org-1');
      for (const pack of packs) {
        expect(pack.activated).toBe(false);
        expect(pack.activeRuleCount).toBe(0);
      }
    });
  });

  describe('activatePack', () => {
    it('throws NotFoundException for unknown pack', async () => {
      await expect(
        service.activatePack('org-1', 'unknown-pack', {}, 'free'),
      ).rejects.toThrow(AppException);
    });

    it('generates Vercel rule for cost-guard when Vercel and Slack are connected', async () => {
      mockIntegrationsService.listByOrg.mockResolvedValue([
        { provider: 'vercel', status: 'active' },
        { provider: 'slack', status: 'active' },
      ]);

      await service.activatePack('org-1', 'cost-guard', { threshold: 75, channel: '#billing' }, 'free');

      expect(mockRulesService.activatePack).toHaveBeenCalledTimes(1);
      const [, packId, yamlArray] = mockRulesService.activatePack.mock.calls[0];
      expect(packId).toBe('cost-guard');
      expect(yamlArray).toHaveLength(1);
      expect(yamlArray[0]).toContain('Vercel Budget Alert');
      expect(yamlArray[0]).toContain('billing.mtd');
      expect(yamlArray[0]).toContain('#billing');
    });

    it('generates both Vercel and Supabase rules when all are connected', async () => {
      mockIntegrationsService.listByOrg.mockResolvedValue([
        { provider: 'vercel', status: 'active' },
        { provider: 'slack', status: 'active' },
        { provider: 'supabase', status: 'active' },
      ]);

      await service.activatePack('org-1', 'cost-guard', {
        threshold: 50,
        channel: '#alerts',
        supabaseThreshold: 5000,
        tableName: 'orders',
      }, 'free');

      const [, , yamlArray] = mockRulesService.activatePack.mock.calls[0];
      expect(yamlArray).toHaveLength(2);
      expect(yamlArray[0]).toContain('Vercel Budget Alert');
      expect(yamlArray[1]).toContain('Supabase Row Limit');
      expect(yamlArray[1]).toContain('table.orders.count');
    });

    it('skips optional Supabase rule when only Vercel+Slack are connected', async () => {
      mockIntegrationsService.listByOrg.mockResolvedValue([
        { provider: 'vercel', status: 'active' },
        { provider: 'slack', status: 'active' },
      ]);

      await service.activatePack('org-1', 'cost-guard', { threshold: 50, channel: '#alerts' }, 'free');

      const [, , yamlArray] = mockRulesService.activatePack.mock.calls[0];
      expect(yamlArray).toHaveLength(1);
      expect(yamlArray[0]).not.toContain('Supabase');
    });

    it('throws 400 when no required integrations are connected for cost-guard', async () => {
      mockIntegrationsService.listByOrg.mockResolvedValue([]);

      await expect(
        service.activatePack('org-1', 'cost-guard', { threshold: 50, channel: '#alerts' }, 'free'),
      ).rejects.toThrow(HttpException);
    });

    it('generates deploy notification for deploy-safety when GitHub + Slack connected', async () => {
      mockIntegrationsService.listByOrg.mockResolvedValue([
        { provider: 'github', status: 'active' },
        { provider: 'slack', status: 'active' },
      ]);

      await service.activatePack('org-1', 'deploy-safety', { repo: 'org/app', channel: '#ops' }, 'free');

      const [, packId, yamlArray] = mockRulesService.activatePack.mock.calls[0];
      expect(packId).toBe('deploy-safety');
      expect(yamlArray).toHaveLength(1);
      expect(yamlArray[0]).toContain('Deploy Notification');
      expect(yamlArray[0]).toContain('check: ref');
      expect(yamlArray[0]).toContain('#ops');
    });

    it('throws 400 for deploy-safety when Slack is not connected', async () => {
      mockIntegrationsService.listByOrg.mockResolvedValue([
        { provider: 'github', status: 'active' },
      ]);

      await expect(
        service.activatePack('org-1', 'deploy-safety', { repo: 'org/app', channel: '#ops' }, 'free'),
      ).rejects.toThrow(HttpException);
    });

    it('generates PR Health rules for pr-health when GitHub connected', async () => {
      mockIntegrationsService.listByOrg.mockResolvedValue([
        { provider: 'github', status: 'active' },
      ]);

      await service.activatePack('org-1', 'pr-health', { repo: 'org/app' }, 'free');

      const [, packId, yamlArray] = mockRulesService.activatePack.mock.calls[0];
      expect(packId).toBe('pr-health');
      expect(yamlArray).toHaveLength(3);
    });

    it('does not count inactive integrations', async () => {
      mockIntegrationsService.listByOrg.mockResolvedValue([
        { provider: 'vercel', status: 'inactive' },
        { provider: 'slack', status: 'inactive' },
      ]);

      await expect(
        service.activatePack('org-1', 'cost-guard', { threshold: 50, channel: '#alerts' }, 'free'),
      ).rejects.toThrow(HttpException);
    });

    it('cost-guard throws when Vercel connected but Slack missing', async () => {
      mockIntegrationsService.listByOrg.mockResolvedValue([
        { provider: 'vercel', status: 'active' },
      ]);

      await expect(
        service.activatePack('org-1', 'cost-guard', { threshold: 50, channel: '#alerts' }, 'free'),
      ).rejects.toThrow('No rules could be created');
    });

    it('cost-guard throws when Slack connected but Vercel missing', async () => {
      mockIntegrationsService.listByOrg.mockResolvedValue([
        { provider: 'slack', status: 'active' },
      ]);

      await expect(
        service.activatePack('org-1', 'cost-guard', { threshold: 50, channel: '#alerts' }, 'free'),
      ).rejects.toThrow('No rules could be created');
    });

    it('deploy-safety skips postDeployHealthCheck when Slack not connected', async () => {
      mockIntegrationsService.listByOrg.mockResolvedValue([
        { provider: 'github', status: 'active' },
      ]);

      await expect(
        service.activatePack('org-1', 'deploy-safety', {
          repo: 'org/app',
          channel: '#ops',
          healthUrl: 'https://app.com/health',
        }, 'free'),
      ).rejects.toThrow('No rules could be created');
    });

    it('deploy-safety includes healthCheck when both GitHub and Slack connected', async () => {
      mockIntegrationsService.listByOrg.mockResolvedValue([
        { provider: 'github', status: 'active' },
        { provider: 'slack', status: 'active' },
      ]);

      await service.activatePack('org-1', 'deploy-safety', {
        repo: 'org/app',
        channel: '#ops',
        healthUrl: 'https://app.com/health',
        delayMinutes: 5,
      }, 'free');

      const [, , yamlArray] = mockRulesService.activatePack.mock.calls[0];
      expect(yamlArray).toHaveLength(2);
      expect(yamlArray[0]).toContain('Deploy Notification');
      expect(yamlArray[1]).toContain('Post-Deploy Health Check');
    });

    it('cost-guard YAML includes correct threshold value from config', async () => {
      mockIntegrationsService.listByOrg.mockResolvedValue([
        { provider: 'vercel', status: 'active' },
        { provider: 'slack', status: 'active' },
      ]);

      await service.activatePack('org-1', 'cost-guard', { threshold: 3, channel: '#alerts' }, 'free');

      const [, , yamlArray] = mockRulesService.activatePack.mock.calls[0];
      expect(yamlArray[0]).toContain('value: 3');
      expect(yamlArray[0]).toContain('channel: "#alerts"');
    });

    it('cost-guard uses default threshold 50 when not provided', async () => {
      mockIntegrationsService.listByOrg.mockResolvedValue([
        { provider: 'vercel', status: 'active' },
        { provider: 'slack', status: 'active' },
      ]);

      await service.activatePack('org-1', 'cost-guard', { channel: '#billing' }, 'free');

      const [, , yamlArray] = mockRulesService.activatePack.mock.calls[0];
      expect(yamlArray[0]).toContain('value: 50');
    });

    it('deploy-safety includes health check rule when healthUrl provided', async () => {
      mockIntegrationsService.listByOrg.mockResolvedValue([
        { provider: 'github', status: 'active' },
        { provider: 'slack', status: 'active' },
      ]);

      await service.activatePack('org-1', 'deploy-safety', {
        repo: 'org/app',
        channel: '#deploys',
        healthUrl: 'https://app.example.com/health',
        delayMinutes: 3,
      }, 'free');

      const [, , yamlArray] = mockRulesService.activatePack.mock.calls[0];
      expect(yamlArray).toHaveLength(2);
      expect(yamlArray[1]).toContain('Post-Deploy Health Check');
      expect(yamlArray[1]).toContain('checking in 3 min');
    });

    it('deploy-safety throws when github connected but slack missing', async () => {
      mockIntegrationsService.listByOrg.mockResolvedValue([
        { provider: 'github', status: 'active' },
      ]);

      await expect(
        service.activatePack('org-1', 'deploy-safety', { repo: 'org/app' }, 'free'),
      ).rejects.toThrow('No rules could be created');
    });

    it('deploy-safety throws when slack connected but github missing', async () => {
      mockIntegrationsService.listByOrg.mockResolvedValue([
        { provider: 'slack', status: 'active' },
      ]);

      await expect(
        service.activatePack('org-1', 'deploy-safety', { repo: 'org/app' }, 'free'),
      ).rejects.toThrow('No rules could be created');
    });

    it('cost-guard YAML is valid parseable rule format', async () => {
      mockIntegrationsService.listByOrg.mockResolvedValue([
        { provider: 'vercel', status: 'active' },
        { provider: 'slack', status: 'active' },
      ]);

      await service.activatePack('org-1', 'cost-guard', { threshold: 10, channel: '#alerts' }, 'free');

      const [, , yamlArray] = mockRulesService.activatePack.mock.calls[0];
      const yaml = yamlArray[0];
      expect(yaml).toContain('name:');
      expect(yaml).toContain('trigger:');
      expect(yaml).toContain('condition:');
      expect(yaml).toContain('action:');
    });

    it('deploy-safety YAML is valid parseable rule format', async () => {
      mockIntegrationsService.listByOrg.mockResolvedValue([
        { provider: 'github', status: 'active' },
        { provider: 'slack', status: 'active' },
      ]);

      await service.activatePack('org-1', 'deploy-safety', { repo: 'org/app', channel: '#deploys' }, 'free');

      const [, , yamlArray] = mockRulesService.activatePack.mock.calls[0];
      const yaml = yamlArray[0];
      expect(yaml).toContain('name:');
      expect(yaml).toContain('trigger:');
      expect(yaml).toContain('condition:');
      expect(yaml).toContain('action:');
    });

    it('passes orgId and packId correctly to rulesService', async () => {
      mockIntegrationsService.listByOrg.mockResolvedValue([
        { provider: 'vercel', status: 'active' },
        { provider: 'slack', status: 'active' },
      ]);

      await service.activatePack('org-xyz', 'cost-guard', { threshold: 50, channel: '#a' }, 'pro');

      expect(mockRulesService.activatePack).toHaveBeenCalledWith(
        'org-xyz',
        'cost-guard',
        expect.any(Array),
        'pro',
      );
    });
  });

  describe('deactivatePack', () => {
    it('delegates to rulesService.deactivatePack', async () => {
      await service.deactivatePack('org-1', 'cost-guard');
      expect(mockRulesService.deactivatePack).toHaveBeenCalledWith('org-1', 'cost-guard');
    });

    it('throws NotFoundException for unknown pack', async () => {
      await expect(
        service.deactivatePack('org-1', 'nonexistent'),
      ).rejects.toThrow(AppException);
    });
  });

  describe('getPackStatus', () => {
    it('throws NotFoundException for unknown pack', async () => {
      await expect(
        service.getPackStatus('org-1', 'bad-id'),
      ).rejects.toThrow(AppException);
    });

    it('returns activated: false when no rules exist', async () => {
      const status = await service.getPackStatus('org-1', 'cost-guard');
      expect(status.activated).toBe(false);
      expect(status.ruleCount).toBe(0);
    });
  });
});
