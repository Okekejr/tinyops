import { describe, it, expect } from 'vitest';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { AUDIT_META_KEY } from '../../common/interceptors/audit.interceptor';
import { PrHealthController } from './pr-health.controller';
import type { AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { RolesGuard } from '../auth/guards/roles.guard';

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
});
