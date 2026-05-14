import { describe, it, expect, vi, beforeEach } from 'vitest';
import { JwtGuard } from './jwt.guard';
import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppException } from '../../../common/app-exception';
import { AuditWriterService } from '../../../common/services/audit-writer.service';
import type { RevocationStoreService } from '../revocation-store.service';
import * as jwt from 'jsonwebtoken';

let mockTokenInvalidatedAt: Date | null = null;
let mockIsRevoked = false;

const mockRevocationStore = {
  getTokenInvalidatedAt: vi.fn(async () => mockTokenInvalidatedAt),
  isRevoked: vi.fn(async () => mockIsRevoked),
} as unknown as RevocationStoreService;

const SECRET = 'test-secret-key';

function createMockContext(authHeader?: string, headers: Record<string, string> = {}): ExecutionContext {
  const request = {
    headers: { authorization: authHeader, ...headers },
    socket: { remoteAddress: '127.0.0.1' },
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
  let mockAuditWriter: { write: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    const reflector = { getAllAndOverride: () => false } as unknown as Reflector;
    mockAuditWriter = { write: vi.fn().mockResolvedValue(undefined) };
    mockTokenInvalidatedAt = null;
    mockIsRevoked = false;
    guard = new JwtGuard(reflector, mockAuditWriter as unknown as AuditWriterService, mockRevocationStore);
    vi.stubEnv('NEXTAUTH_SECRET', SECRET);
  });

  it('allows valid HS256 token', async () => {
    const token = jwt.sign({ userId: 'u1', orgId: 'o1', orgRole: 'owner' }, SECRET, { algorithm: 'HS256' });
    const context = createMockContext(`Bearer ${token}`);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    const req = context.switchToHttp().getRequest() as { user: { userId: string } };
    expect(req.user.userId).toBe('u1');
    expect(mockAuditWriter.write).not.toHaveBeenCalled();
  });

  it('rejects missing authorization header', async () => {
    const context = createMockContext();
    await expect(guard.canActivate(context)).rejects.toThrow(AppException);
  });

  it('rejects non-Bearer token', async () => {
    const context = createMockContext('Basic abc123');
    await expect(guard.canActivate(context)).rejects.toThrow(AppException);
  });

  it('rejects expired token without writing security audit event', async () => {
    const token = jwt.sign(
      { userId: 'u1', orgId: 'o1', orgRole: 'owner' },
      SECRET,
      { algorithm: 'HS256', expiresIn: '-1s' },
    );
    const context = createMockContext(`Bearer ${token}`);
    await expect(guard.canActivate(context)).rejects.toThrow(AppException);
    expect(mockAuditWriter.write).not.toHaveBeenCalled();
  });

  it('rejects token signed with wrong secret and writes audit event', async () => {
    const token = jwt.sign({ userId: 'u1', orgId: 'o1', orgRole: 'owner' }, 'wrong-secret', { algorithm: 'HS256' });
    const context = createMockContext(`Bearer ${token}`, { 'user-agent': 'TestAgent/1.0', 'x-forwarded-for': '1.2.3.4' });
    await expect(guard.canActivate(context)).rejects.toThrow(AppException);
    expect(mockAuditWriter.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'security.token_rejected',
        resourceType: 'auth',
        metadata: expect.objectContaining({
          ip: '1.2.3.4',
          userAgent: 'TestAgent/1.0',
          tokenAlg: 'HS256',
        }),
      }),
    );
  });

  it('rejects token without userId', async () => {
    const token = jwt.sign({ orgId: 'o1' }, SECRET, { algorithm: 'HS256' });
    const context = createMockContext(`Bearer ${token}`);
    await expect(guard.canActivate(context)).rejects.toThrow(AppException);
  });

  it('rejects token with alg: "none"', async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ userId: 'u1', orgId: 'o1', orgRole: 'admin' })).toString('base64url');
    const maliciousToken = `${header}.${payload}.`;
    const context = createMockContext(`Bearer ${maliciousToken}`);
    await expect(guard.canActivate(context)).rejects.toThrow(AppException);
    expect(mockAuditWriter.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'security.token_rejected',
        metadata: expect.objectContaining({
          tokenAlg: 'none',
          claimedOrgId: 'o1',
        }),
      }),
    );
  });

  it('rejects token with alg: "RS256" (algorithm confusion attack)', async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ userId: 'u1', orgId: 'o1', orgRole: 'owner' })).toString('base64url');
    const fakeToken = `${header}.${payload}.fake-signature`;
    const context = createMockContext(`Bearer ${fakeToken}`);
    await expect(guard.canActivate(context)).rejects.toThrow(AppException);
    expect(mockAuditWriter.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'security.token_rejected',
        metadata: expect.objectContaining({
          tokenAlg: 'RS256',
        }),
      }),
    );
  });

  it('handles oversized token headers safely', async () => {
    const hugeHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT', junk: 'x'.repeat(5000) })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ userId: 'u1', orgId: 'o1', orgRole: 'owner' })).toString('base64url');
    const maliciousToken = `${hugeHeader}.${payload}.`;
    const context = createMockContext(`Bearer ${maliciousToken}`);
    await expect(guard.canActivate(context)).rejects.toThrow(AppException);
    expect(mockAuditWriter.write).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          tokenAlg: 'unknown',
        }),
      }),
    );
  });

  it('extracts client IP from X-Forwarded-For', async () => {
    const token = jwt.sign({ userId: 'u1', orgId: 'o1', orgRole: 'owner' }, 'wrong-secret', { algorithm: 'HS256' });
    const context = createMockContext(`Bearer ${token}`, { 'x-forwarded-for': '203.0.113.50, 10.0.0.1' });
    await expect(guard.canActivate(context)).rejects.toThrow(AppException);
    expect(mockAuditWriter.write).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          ip: '203.0.113.50',
        }),
      }),
    );
  });

  it('rejects token issued before tokenInvalidatedAt', async () => {
    const futureInvalidation = new Date(Date.now() + 3600_000);
    mockTokenInvalidatedAt = futureInvalidation;

    const token = jwt.sign(
      { userId: 'invalidated-user', orgId: 'o1', orgRole: 'owner' },
      SECRET,
      { algorithm: 'HS256' },
    );
    const context = createMockContext(`Bearer ${token}`);
    await expect(guard.canActivate(context)).rejects.toThrow(AppException);
    expect(mockAuditWriter.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'security.token_invalidated',
        metadata: expect.objectContaining({ reason: 'token_issued_before_invalidation' }),
      }),
    );
  });

  it('allows token issued after tokenInvalidatedAt', async () => {
    const pastDate = new Date(Date.now() - 7200_000);
    mockTokenInvalidatedAt = pastDate;

    const token = jwt.sign(
      { userId: 'valid-user', orgId: 'o1', orgRole: 'owner' },
      SECRET,
      { algorithm: 'HS256' },
    );
    const context = createMockContext(`Bearer ${token}`);
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('rejects token when session is revoked', async () => {
    mockIsRevoked = true;

    const token = jwt.sign(
      { userId: 'u1', orgId: 'o1', orgRole: 'owner', sid: 'session-123' },
      SECRET,
      { algorithm: 'HS256' },
    );
    const context = createMockContext(`Bearer ${token}`);
    await expect(guard.canActivate(context)).rejects.toThrow(AppException);
    expect(mockAuditWriter.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'security.session_revoked',
      }),
    );
  });
});
