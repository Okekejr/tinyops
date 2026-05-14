import { describe, it, expect } from 'vitest';
import { RolesGuard } from './roles.guard';
import { Reflector } from '@nestjs/core';
import { ExecutionContext } from '@nestjs/common';
import { AppException } from '../../../common/app-exception';

function createMockContext(orgRole: string): ExecutionContext {
  const request = { user: { userId: 'u1', orgId: 'o1', orgRole } };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as unknown as ExecutionContext;
}

function createGuard(requiredRoles: string[] | undefined): RolesGuard {
  const reflector = {
    getAllAndOverride: () => requiredRoles,
  } as unknown as Reflector;
  return new RolesGuard(reflector);
}

describe('RolesGuard', () => {
  it('allows access when no roles are required', () => {
    const guard = createGuard(undefined);
    expect(guard.canActivate(createMockContext('member'))).toBe(true);
  });

  it('allows access when user has a required role', () => {
    const guard = createGuard(['owner', 'admin']);
    expect(guard.canActivate(createMockContext('admin'))).toBe(true);
  });

  it('denies access when user lacks the required role', () => {
    const guard = createGuard(['owner']);
    expect(() => guard.canActivate(createMockContext('member'))).toThrow(AppException);
  });

  it('includes "owner" in error message for owner-only routes', () => {
    const guard = createGuard(['owner']);
    try {
      guard.canActivate(createMockContext('member'));
      expect.fail('should have thrown');
    } catch (e) {
      expect((e as AppException).message).toBe(
        'This action requires the owner role. Contact your team owner to request access.',
      );
    }
  });

  it('includes "owner or admin" in error message for owner+admin routes', () => {
    const guard = createGuard(['owner', 'admin']);
    try {
      guard.canActivate(createMockContext('member'));
      expect.fail('should have thrown');
    } catch (e) {
      expect((e as AppException).message).toBe(
        'This action requires the owner or admin role. Contact your team owner to request access.',
      );
    }
  });
});
