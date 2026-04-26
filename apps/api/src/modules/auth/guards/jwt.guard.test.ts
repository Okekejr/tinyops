import { describe, it, expect, vi, beforeEach } from 'vitest';
import { JwtGuard } from './jwt.guard';
import { UnauthorizedException, ExecutionContext } from '@nestjs/common';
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
  } as unknown as ExecutionContext;
}

describe('JwtGuard', () => {
  let guard: JwtGuard;

  beforeEach(() => {
    guard = new JwtGuard();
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
    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
  });

  it('rejects non-Bearer token', () => {
    const context = createMockContext('Basic abc123');
    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
  });

  it('rejects expired token', () => {
    const token = jwt.sign(
      { userId: 'u1', orgId: 'o1', orgRole: 'owner' },
      SECRET,
      { expiresIn: '-1s' },
    );
    const context = createMockContext(`Bearer ${token}`);
    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
  });

  it('rejects token signed with wrong secret', () => {
    const token = jwt.sign({ userId: 'u1', orgId: 'o1', orgRole: 'owner' }, 'wrong-secret');
    const context = createMockContext(`Bearer ${token}`);
    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
  });

  it('rejects token without userId', () => {
    const token = jwt.sign({ orgId: 'o1' }, SECRET);
    const context = createMockContext(`Bearer ${token}`);
    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
  });
});
