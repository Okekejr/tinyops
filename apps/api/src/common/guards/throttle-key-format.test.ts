import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ExecutionContext } from '@nestjs/common';
import { IntegrationsPublicThrottleGuard } from './integrations-public-throttle.guard';
import { PreviewCheckThrottleGuard } from './preview-check-throttle.guard';
import { SlugCheckThrottleGuard } from './simple-throttle.guard';
import { AccountDeletionThrottleGuard } from './account-deletion-throttle.guard';

function mockContext(overrides: { ip?: string; userId?: string; headers?: Record<string, string> } = {}): ExecutionContext {
  const request = {
    ip: overrides.ip ?? '192.168.1.1',
    socket: { remoteAddress: overrides.ip ?? '192.168.1.1' },
    headers: overrides.headers ?? {},
    user: overrides.userId ? { userId: overrides.userId } : undefined,
  };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function mockRedis() {
  return {
    eval: vi.fn().mockResolvedValue(1),
    incr: vi.fn().mockResolvedValue(1),
    expire: vi.fn().mockResolvedValue(1),
    ttl: vi.fn().mockResolvedValue(60),
  };
}

describe('Throttle Redis Key Formats (behavioral contract)', () => {
  it('IntegrationsPublicThrottleGuard passes throttle:integrations-public:{ip} to eval', async () => {
    const redis = mockRedis();
    const guard = new IntegrationsPublicThrottleGuard(redis as any);
    await guard.canActivate(mockContext({ ip: '10.0.0.1' }));
    expect(redis.eval).toHaveBeenCalledWith(
      expect.any(String), 1, 'throttle:integrations-public:10.0.0.1', expect.any(String),
    );
  });

  it('PreviewCheckThrottleGuard passes throttle:preview-check:{userId} to eval', async () => {
    const redis = mockRedis();
    const guard = new PreviewCheckThrottleGuard(redis as any);
    await guard.canActivate(mockContext({ userId: 'usr_abc' }));
    expect(redis.eval).toHaveBeenCalledWith(
      expect.any(String), 1, 'throttle:preview-check:usr_abc', expect.any(String),
    );
  });

  it('SlugCheckThrottleGuard passes throttle:slug-check:{userId} to incr', async () => {
    const redis = mockRedis();
    const guard = new SlugCheckThrottleGuard(redis as any);
    await guard.canActivate(mockContext({ userId: 'usr_xyz' }));
    expect(redis.incr).toHaveBeenCalledWith('throttle:slug-check:usr_xyz');
  });

  it('AccountDeletionThrottleGuard passes throttle:confirm-deletion:{ip} to incr', async () => {
    const redis = mockRedis();
    const guard = new AccountDeletionThrottleGuard(redis as any);
    await guard.canActivate(mockContext({ ip: '172.16.0.1' }));
    expect(redis.incr).toHaveBeenCalledWith('throttle:confirm-deletion:172.16.0.1');
  });
});
