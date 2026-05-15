import { describe, it, expect } from 'vitest';
import { OrgGuard } from './org.guard';
import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppException } from '../../../common/app-exception';

function createMockContext(
  user: { orgId?: string } | undefined,
  params: Record<string, string> = {},
  body: Record<string, string> = {},
): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ user, params, body }),
    }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as unknown as ExecutionContext;
}

function createReflector(isPublic = false): Reflector {
  return { getAllAndOverride: () => isPublic } as unknown as Reflector;
}

describe('OrgGuard', () => {
  const guard = new OrgGuard(createReflector(false));

  it('allows request with valid org context', () => {
    const context = createMockContext({ orgId: 'o1' });
    expect(guard.canActivate(context)).toBe(true);
  });

  it('rejects request without orgId', () => {
    const context = createMockContext({});
    expect(() => guard.canActivate(context)).toThrow(AppException);
  });

  it('rejects request without user', () => {
    const context = createMockContext(undefined);
    expect(() => guard.canActivate(context)).toThrow(AppException);
  });

  it('rejects request accessing different org via params', () => {
    const context = createMockContext({ orgId: 'o1' }, { orgId: 'o2' });
    expect(() => guard.canActivate(context)).toThrow(AppException);
  });

  it('rejects request accessing different org via body', () => {
    const context = createMockContext({ orgId: 'o1' }, {}, { orgId: 'o2' });
    expect(() => guard.canActivate(context)).toThrow(AppException);
  });

  it('allows request when param orgId matches user orgId', () => {
    const context = createMockContext({ orgId: 'o1' }, { orgId: 'o1' });
    expect(guard.canActivate(context)).toBe(true);
  });

  it('skips org validation on @Public() routes', () => {
    const publicGuard = new OrgGuard(createReflector(true));
    const context = createMockContext(undefined);
    expect(publicGuard.canActivate(context)).toBe(true);
  });
});
