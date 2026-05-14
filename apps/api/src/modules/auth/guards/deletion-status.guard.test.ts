import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DeletionStatusGuard } from './deletion-status.guard';

let queryResults: unknown[] = [];
let queryIndex = 0;

vi.mock('@tinyops/db', () => {
  const chain = () => {
    const handler: ProxyHandler<() => void> = {
      get: (_t, prop) => {
        if (prop === 'then') return (resolve: (v: unknown) => void) => Promise.resolve(queryResults[queryIndex++] ?? []).then(resolve);
        return () => new Proxy(() => {}, handler);
      },
      apply: () => new Proxy(() => {}, handler),
    };
    return new Proxy(() => {}, handler);
  };
  return { getDb: () => ({ select: chain }), users: {} };
});

vi.mock('drizzle-orm', () => ({
  eq: (...a: unknown[]) => a,
}));

function createContext(overrides: {
  method?: string;
  userId?: string | null;
  isPublic?: boolean;
  skipDeletion?: boolean;
}) {
  const { method = 'GET', userId = 'user-1', isPublic = false, skipDeletion = false } = overrides;
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        method,
        user: userId ? { userId } : undefined,
      }),
    }),
    getHandler: () => ({}),
    getClass: () => ({}),
    __isPublic: isPublic,
    __skipDeletion: skipDeletion,
  };
}

describe('DeletionStatusGuard', () => {
  let guard: DeletionStatusGuard;
  let mockReflector: { getAllAndOverride: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.clearAllMocks();
    queryIndex = 0;
    queryResults = [];
    mockReflector = {
      getAllAndOverride: vi.fn().mockReturnValue(false),
    };
    guard = new DeletionStatusGuard(mockReflector as never);
  });

  it('allows all requests when user status is active', async () => {
    queryResults = [[{ deletionStatus: 'active' }]];
    const ctx = createContext({ method: 'POST' });
    const result = await guard.canActivate(ctx as never);
    expect(result).toBe(true);
  });

  it('allows GET requests when status is pending_deletion', async () => {
    queryResults = [[{ deletionStatus: 'pending_deletion' }]];
    const ctx = createContext({ method: 'GET' });
    const result = await guard.canActivate(ctx as never);
    expect(result).toBe(true);
  });

  it('blocks POST when status is pending_deletion', async () => {
    queryResults = [[{ deletionStatus: 'pending_deletion' }]];
    const ctx = createContext({ method: 'POST' });
    await expect(guard.canActivate(ctx as never)).rejects.toThrow();
  });

  it('blocks PUT when status is pending_deletion', async () => {
    queryResults = [[{ deletionStatus: 'pending_deletion' }]];
    const ctx = createContext({ method: 'PUT' });
    await expect(guard.canActivate(ctx as never)).rejects.toThrow();
  });

  it('blocks PATCH when status is pending_deletion', async () => {
    queryResults = [[{ deletionStatus: 'pending_deletion' }]];
    const ctx = createContext({ method: 'PATCH' });
    await expect(guard.canActivate(ctx as never)).rejects.toThrow();
  });

  it('blocks DELETE when status is pending_deletion', async () => {
    queryResults = [[{ deletionStatus: 'pending_deletion' }]];
    const ctx = createContext({ method: 'DELETE' });
    await expect(guard.canActivate(ctx as never)).rejects.toThrow();
  });

  it('allows request when no userId in request', async () => {
    const ctx = createContext({ userId: null });
    const result = await guard.canActivate(ctx as never);
    expect(result).toBe(true);
  });

  it('defaults to active when user not found in DB', async () => {
    queryResults = [[]];
    const ctx = createContext({ method: 'POST' });
    const result = await guard.canActivate(ctx as never);
    expect(result).toBe(true);
  });

  it('bypasses for @Public() endpoints', async () => {
    mockReflector.getAllAndOverride.mockReturnValueOnce(true);
    const ctx = createContext({ method: 'POST' });
    const result = await guard.canActivate(ctx as never);
    expect(result).toBe(true);
  });

  it('bypasses for @SkipDeletionCheck() endpoints', async () => {
    mockReflector.getAllAndOverride
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    const ctx = createContext({ method: 'POST' });
    const result = await guard.canActivate(ctx as never);
    expect(result).toBe(true);
  });

  it('caches status for subsequent calls', async () => {
    queryResults = [[{ deletionStatus: 'active' }]];
    const ctx = createContext({ method: 'POST' });
    await guard.canActivate(ctx as never);
    await guard.canActivate(ctx as never);
    expect(queryIndex).toBe(1);
  });
});
