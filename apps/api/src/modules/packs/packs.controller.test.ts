import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Reflector } from '@nestjs/core';
import { HttpStatus } from '@nestjs/common';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { AUDIT_META_KEY } from '../../common/interceptors/audit.interceptor';
import { PacksController } from './packs.controller';
import type { AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { RolesGuard } from '../auth/guards/roles.guard';

vi.mock('../../common/validate', () => ({
  validate: vi.fn((_schema: unknown, data: unknown) => data),
}));

vi.mock('../../common/app-exception', () => ({
  AppException: class extends Error {
    code: string;
    status: number;
    recoverable: boolean;
    constructor(opts: { code: string; message: string; status: number; recoverable?: boolean }) {
      super(opts.message);
      this.code = opts.code;
      this.status = opts.status;
      this.recoverable = opts.recoverable ?? true;
    }
  },
}));

function makeReq(role: string = 'member'): AuthenticatedRequest {
  return {
    user: { userId: 'user-1', orgId: 'org-1', orgRole: role },
  } as AuthenticatedRequest;
}

describe('PacksController — role guards', () => {
  let controller: PacksController;
  const mockPacksService = {
    listPacks: vi.fn().mockResolvedValue([]),
    getPackStatus: vi.fn().mockResolvedValue({}),
    getPackRules: vi.fn().mockResolvedValue([]),
    activatePack: vi.fn().mockResolvedValue({ activated: true }),
    deactivatePack: vi.fn().mockResolvedValue({ deactivated: true }),
  };
  const mockOrgsService = {
    findById: vi.fn().mockResolvedValue({ plan: 'free', notificationPreferences: {} }),
    updateNotificationPreferences: vi.fn().mockResolvedValue(undefined),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    controller = new PacksController(mockPacksService as never, mockOrgsService as never);
  });

  describe('@Roles decorator metadata', () => {
    it('activate requires owner or admin', () => {
      const roles = Reflect.getMetadata(ROLES_KEY, PacksController.prototype.activate);
      expect(roles).toEqual(['owner', 'admin']);
    });

    it('deactivate requires owner or admin', () => {
      const roles = Reflect.getMetadata(ROLES_KEY, PacksController.prototype.deactivate);
      expect(roles).toEqual(['owner', 'admin']);
    });

    it('updateNotificationPreferences requires owner or admin', () => {
      const roles = Reflect.getMetadata(ROLES_KEY, PacksController.prototype.updateNotificationPreferences);
      expect(roles).toEqual(['owner', 'admin']);
    });

    it('listPacks has no role restriction', () => {
      const roles = Reflect.getMetadata(ROLES_KEY, PacksController.prototype.listPacks);
      expect(roles).toBeUndefined();
    });

    it('getStatus has no role restriction', () => {
      const roles = Reflect.getMetadata(ROLES_KEY, PacksController.prototype.getStatus);
      expect(roles).toBeUndefined();
    });

    it('getNotificationPreferences has no role restriction', () => {
      const roles = Reflect.getMetadata(ROLES_KEY, PacksController.prototype.getNotificationPreferences);
      expect(roles).toBeUndefined();
    });
  });

  describe('@Audit decorator metadata', () => {
    it('activate has audit with pack.activated action', () => {
      const meta = Reflect.getMetadata(AUDIT_META_KEY, PacksController.prototype.activate);
      expect(meta).toMatchObject({ action: 'pack.activated', resourceType: 'pack' });
      expect(meta.getMetadata).toBeTypeOf('function');
    });

    it('deactivate has audit with pack.deactivated action', () => {
      const meta = Reflect.getMetadata(AUDIT_META_KEY, PacksController.prototype.deactivate);
      expect(meta).toMatchObject({ action: 'pack.deactivated', resourceType: 'pack' });
    });

    it('updateNotificationPreferences has audit', () => {
      const meta = Reflect.getMetadata(AUDIT_META_KEY, PacksController.prototype.updateNotificationPreferences);
      expect(meta).toMatchObject({ action: 'pack.notification_preferences_updated', resourceType: 'pack' });
    });

    it('listPacks has no audit', () => {
      const meta = Reflect.getMetadata(AUDIT_META_KEY, PacksController.prototype.listPacks);
      expect(meta).toBeUndefined();
    });
  });

  describe('RolesGuard integration', () => {
    it('rejects member role for activate', () => {
      const reflector = new Reflector();
      const guard = new RolesGuard(reflector);

      const context = {
        getHandler: () => PacksController.prototype.activate,
        getClass: () => PacksController,
        switchToHttp: () => ({
          getRequest: () => makeReq('member'),
        }),
      } as never;

      expect(() => guard.canActivate(context)).toThrow('requires the owner or admin role');
    });

    it('allows admin role for activate', () => {
      const reflector = new Reflector();
      const guard = new RolesGuard(reflector);

      const context = {
        getHandler: () => PacksController.prototype.activate,
        getClass: () => PacksController,
        switchToHttp: () => ({
          getRequest: () => makeReq('admin'),
        }),
      } as never;

      expect(guard.canActivate(context)).toBe(true);
    });

    it('allows owner role for deactivate', () => {
      const reflector = new Reflector();
      const guard = new RolesGuard(reflector);

      const context = {
        getHandler: () => PacksController.prototype.deactivate,
        getClass: () => PacksController,
        switchToHttp: () => ({
          getRequest: () => makeReq('owner'),
        }),
      } as never;

      expect(guard.canActivate(context)).toBe(true);
    });

    it('rejects member role for deactivate', () => {
      const reflector = new Reflector();
      const guard = new RolesGuard(reflector);

      const context = {
        getHandler: () => PacksController.prototype.deactivate,
        getClass: () => PacksController,
        switchToHttp: () => ({
          getRequest: () => makeReq('member'),
        }),
      } as never;

      expect(() => guard.canActivate(context)).toThrow('requires the owner or admin role');
    });

    it('rejects member role for updateNotificationPreferences', () => {
      const reflector = new Reflector();
      const guard = new RolesGuard(reflector);

      const context = {
        getHandler: () => PacksController.prototype.updateNotificationPreferences,
        getClass: () => PacksController,
        switchToHttp: () => ({
          getRequest: () => makeReq('member'),
        }),
      } as never;

      expect(() => guard.canActivate(context)).toThrow('requires the owner or admin role');
    });

    it('allows read endpoints for member role', () => {
      const reflector = new Reflector();
      const guard = new RolesGuard(reflector);

      const context = {
        getHandler: () => PacksController.prototype.listPacks,
        getClass: () => PacksController,
        switchToHttp: () => ({
          getRequest: () => makeReq('member'),
        }),
      } as never;

      expect(guard.canActivate(context)).toBe(true);
    });
  });

  describe('controller method behavior', () => {
    it('activate calls service for admin', async () => {
      const result = await controller.activate(makeReq('admin'), 'cost-guard', {});
      expect(mockPacksService.activatePack).toHaveBeenCalledWith('org-1', 'cost-guard', {}, 'free');
      expect(result).toEqual({ activated: true });
    });

    it('deactivate calls service for admin', async () => {
      const result = await controller.deactivate(makeReq('admin'), 'cost-guard');
      expect(mockPacksService.deactivatePack).toHaveBeenCalledWith('org-1', 'cost-guard');
      expect(result).toEqual({ deactivated: true });
    });
  });
});
