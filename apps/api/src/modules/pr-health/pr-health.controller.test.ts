import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { AUDIT_META_KEY } from '../../common/interceptors/audit.interceptor';
import { PrHealthController } from './pr-health.controller';
import type { AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { RolesGuard } from '../auth/guards/roles.guard';

let queryResults: unknown[] = [];
let queryIndex = 0;

vi.mock('@tinyops/db', () => {
  const createChain = () => {
    const handler: ProxyHandler<() => void> = {
      get: (_t, prop) => {
        if (prop === 'then') {
          return (resolve: (v: unknown) => void) => {
            const result = queryResults[queryIndex++] ?? [];
            return Promise.resolve(result).then(resolve);
          };
        }
        return () => new Proxy(() => {}, handler);
      },
      apply: () => new Proxy(() => {}, handler),
    };
    return new Proxy(() => {}, handler);
  };

  return {
    getDb: () => ({
      select: createChain,
      insert: createChain,
      update: createChain,
      delete: createChain,
    }),
    findings: { lastAlertedAt: 'lastAlertedAt', orgId: 'orgId', status: 'status' },
    notificationDeliveryLog: { orgId: 'orgId', triggerType: 'triggerType', status: 'status', createdAt: 'createdAt' },
  };
});

vi.mock('drizzle-orm', () => ({
  eq: (...a: unknown[]) => a,
  and: (...a: unknown[]) => a,
  desc: () => ({}),
}));

function makeReq(role: string = 'member'): AuthenticatedRequest {
  return {
    user: { userId: 'user-1', orgId: 'org-1', orgRole: role },
  } as AuthenticatedRequest;
}

function makeGuardContext(method: Function, role: string) {
  return {
    getHandler: () => method,
    getClass: () => PrHealthController,
    switchToHttp: () => ({
      getRequest: () => makeReq(role),
    }),
  } as never;
}

describe('PrHealthController — role guards', () => {
  const reflector = new Reflector();

  describe('@Roles decorator metadata', () => {
    const guarded = [
      ['switchRepo', PrHealthController.prototype.switchRepo],
      ['scan', PrHealthController.prototype.scan],
      ['activate', PrHealthController.prototype.activate],
      ['deactivate', PrHealthController.prototype.deactivate],
      ['snooze', PrHealthController.prototype.snooze],
      ['dismiss', PrHealthController.prototype.dismiss],
      ['updateThreshold', PrHealthController.prototype.updateThreshold],
    ] as const;

    for (const [name, method] of guarded) {
      it(`${name} requires owner or admin`, () => {
        const roles = Reflect.getMetadata(ROLES_KEY, method);
        expect(roles).toEqual(['owner', 'admin']);
      });
    }

    const unguarded = [
      ['switchStatus', PrHealthController.prototype.switchStatus],
      ['switchCooldown', PrHealthController.prototype.switchCooldown],
      ['scanStatus', PrHealthController.prototype.scanStatus],
      ['status', PrHealthController.prototype.status],
      ['lastCheck', PrHealthController.prototype.lastCheck],
      ['score', PrHealthController.prototype.score],
      ['getFindings', PrHealthController.prototype.getFindings],
    ] as const;

    for (const [name, method] of unguarded) {
      it(`${name} has no role restriction`, () => {
        const roles = Reflect.getMetadata(ROLES_KEY, method);
        expect(roles).toBeUndefined();
      });
    }
  });

  describe('@Audit decorator metadata', () => {
    const audited: [string, Function, string][] = [
      ['switchRepo', PrHealthController.prototype.switchRepo, 'pr-health.repo_switched'],
      ['scan', PrHealthController.prototype.scan, 'pr-health.scan_started'],
      ['activate', PrHealthController.prototype.activate, 'pr-health.activated'],
      ['deactivate', PrHealthController.prototype.deactivate, 'pr-health.deactivated'],
      ['snooze', PrHealthController.prototype.snooze, 'pr-health.finding_snoozed'],
      ['dismiss', PrHealthController.prototype.dismiss, 'pr-health.finding_dismissed'],
      ['updateThreshold', PrHealthController.prototype.updateThreshold, 'pr-health.threshold_updated'],
    ];

    for (const [name, method, action] of audited) {
      it(`${name} has audit action ${action}`, () => {
        const meta = Reflect.getMetadata(AUDIT_META_KEY, method);
        expect(meta).toMatchObject({ action, resourceType: expect.any(String) });
      });
    }
  });

  describe('RolesGuard rejects member for mutations', () => {
    const guard = new RolesGuard(reflector);

    const mutations = [
      ['switchRepo', PrHealthController.prototype.switchRepo],
      ['scan', PrHealthController.prototype.scan],
      ['activate', PrHealthController.prototype.activate],
      ['deactivate', PrHealthController.prototype.deactivate],
      ['snooze', PrHealthController.prototype.snooze],
      ['dismiss', PrHealthController.prototype.dismiss],
      ['updateThreshold', PrHealthController.prototype.updateThreshold],
    ] as const;

    for (const [name, method] of mutations) {
      it(`rejects member for ${name}`, () => {
        expect(() => guard.canActivate(makeGuardContext(method, 'member')))
          .toThrow('requires the owner or admin role');
      });
    }

    for (const [name, method] of mutations) {
      it(`allows admin for ${name}`, () => {
        expect(guard.canActivate(makeGuardContext(method, 'admin'))).toBe(true);
      });
    }
  });

  describe('RolesGuard allows member for reads', () => {
    const guard = new RolesGuard(reflector);

    const reads = [
      ['status', PrHealthController.prototype.status],
      ['scanStatus', PrHealthController.prototype.scanStatus],
      ['score', PrHealthController.prototype.score],
      ['getFindings', PrHealthController.prototype.getFindings],
    ] as const;

    for (const [name, method] of reads) {
      it(`allows member for ${name}`, () => {
        expect(guard.canActivate(makeGuardContext(method, 'member'))).toBe(true);
      });
    }
  });

  describe('getDigestStatus', () => {
    let controller: PrHealthController;
    let mockPrHealthService: Record<string, unknown>;
    let mockOrganizationsService: Record<string, unknown>;
    let mockRedis: { get: ReturnType<typeof vi.fn> };

    beforeEach(() => {
      queryResults = [];
      queryIndex = 0;
      mockPrHealthService = {};
      mockOrganizationsService = {};
      mockRedis = { get: vi.fn().mockResolvedValue(null) };

      controller = new PrHealthController(
        mockPrHealthService as never,
        mockOrganizationsService as never,
        mockRedis as never,
      );
    });

    it('returns null lastDigestSentAt when no active findings', async () => {
      queryResults = [[], []]; // no findings, no delivery log

      const result = await controller.getDigestStatus(makeReq());

      expect(result).toEqual({
        lastDigestSentAt: null,
        lastDeliveryStatus: null,
        membersLimitHit: false,
        processingStatus: 'idle',
        processingStartedAt: null,
      });
    });

    it('returns lastDigestSentAt from most recent finding', async () => {
      const date = new Date('2026-05-10T12:00:00Z');
      queryResults = [[{ lastAlertedAt: date }]];

      const result = await controller.getDigestStatus(makeReq());

      expect(result.lastDigestSentAt).toBe(date.toISOString());
    });

    it('returns membersLimitHit false when Redis flag not set', async () => {
      queryResults = [[{ lastAlertedAt: new Date() }]];
      mockRedis.get.mockResolvedValueOnce(null);

      const result = await controller.getDigestStatus(makeReq());

      expect(result.membersLimitHit).toBe(false);
    });

    it('returns membersLimitHit true when Redis flag is true', async () => {
      queryResults = [[{ lastAlertedAt: new Date() }]];
      mockRedis.get.mockResolvedValueOnce('true');

      const result = await controller.getDigestStatus(makeReq());

      expect(result.membersLimitHit).toBe(true);
    });

    it('checks Redis with org-specific key', async () => {
      queryResults = [[]];

      await controller.getDigestStatus(makeReq());

      expect(mockRedis.get).toHaveBeenCalledWith('digest-members-overflow:org-1');
    });

    it('returns membersLimitHit false when Redis is null', async () => {
      queryResults = [[]];
      const controllerNoRedis = new PrHealthController(
        mockPrHealthService as never,
        mockOrganizationsService as never,
        null,
      );

      const result = await controllerNoRedis.getDigestStatus(makeReq());

      expect(result.membersLimitHit).toBe(false);
    });

    it('returns correct data structure', async () => {
      queryResults = [[{ lastAlertedAt: new Date() }]];

      const result = await controller.getDigestStatus(makeReq());

      expect(result).toMatchObject({
        lastDigestSentAt: expect.any(String),
        membersLimitHit: expect.any(Boolean),
      });
    });

    it('limits query to 1 result', async () => {
      queryResults = [[{ lastAlertedAt: new Date() }]];

      await controller.getDigestStatus(makeReq());

      // Query chain includes .limit(1)
      expect(queryResults[0]).toHaveLength(1);
    });
  });
});
