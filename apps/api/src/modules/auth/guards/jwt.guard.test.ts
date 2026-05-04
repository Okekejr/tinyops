import { describe, it, expect, vi, beforeEach } from 'vitest';
import { JwtGuard } from './jwt.guard';
import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppException } from '../../../common/app-exception';
import * as jwt from 'jsonwebtoken';

const SECRET = 'test-secret-key';

function createMockContext(authHeader?: string): ExecutionContext {
  const request = {
    headers: { authorization: authHeader },
    user: undefined as unknown,
  };
  return {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as unknown as ExecutionContext;
}

describe('JwtGuard', () => {
  let guard: JwtGuard;

  beforeEach(() => {
    const reflector = { getAllAndOverride: () => false } as unknown as Reflector;
    guard = new JwtGuard(reflector);
    vi.stubEnv('NEXTAUTH_SECRET', SECRET);
  });

  it('allows valid token', () => {
    const token = jwt.sign({ userId: 'u1', orgId: 'o1', orgRole: 'owner' }, SECRET);
    const context = createMockContext(`Bearer ${token}`);
    expect(guard.canActivate(context)).toBe(true);
    const req = context.switchToHttp().getRequest() as { user: { userId: string } };
    expect(req.user.userId).toBe('u1');
  });

  it('rejects missing authorization header', () => {
    const context = createMockContext();
    expect(() => guard.canActivate(context)).toThrow(AppException);
  });

  it('rejects non-Bearer token', () => {
    const context = createMockContext('Basic abc123');
    expect(() => guard.canActivate(context)).toThrow(AppException);
  });

  it('rejects expired token', () => {
    const token = jwt.sign(
      { userId: 'u1', orgId: 'o1', orgRole: 'owner' },
      SECRET,
      { expiresIn: '-1s' },
    );
    const context = createMockContext(`Bearer ${token}`);
    expect(() => guard.canActivate(context)).toThrow(AppException);
  });

  it('rejects token signed with wrong secret', () => {
    const token = jwt.sign({ userId: 'u1', orgId: 'o1', orgRole: 'owner' }, 'wrong-secret');
    const context = createMockContext(`Bearer ${token}`);
    expect(() => guard.canActivate(context)).toThrow(AppException);
  });

  it('rejects token without userId', () => {
    const token = jwt.sign({ orgId: 'o1' }, SECRET);
    const context = createMockContext(`Bearer ${token}`);
    expect(() => guard.canActivate(context)).toThrow(AppException);
  });
});
