import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const mockSendEmail = vi.fn().mockResolvedValue(undefined);

function createMockDb() {
  let selectResults: unknown[][] = [];
  let selectCallIndex = 0;
  let deleteCalled = false;
  let deleteWhereFn = vi.fn().mockResolvedValue(undefined);

  const chain: Record<string, ReturnType<typeof vi.fn>> = {};

  chain.select = vi.fn(() => chain);
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => {
    const result = selectResults[selectCallIndex] ?? [];
    selectCallIndex++;
    const thenableChain = {
      ...chain,
      limit: vi.fn(() => Promise.resolve(result)),
      then: (resolve: (val: unknown) => void) => resolve(result),
    };
    return thenableChain;
  });
  chain.limit = vi.fn(() => Promise.resolve([]));
  chain.update = vi.fn(() => chain);
  chain.set = vi.fn(() => chain);
  chain.insert = vi.fn(() => chain);
  chain.values = vi.fn().mockResolvedValue(undefined);
  chain.delete = vi.fn(() => {
    deleteCalled = true;
    return { where: deleteWhereFn };
  });

  return {
    chain,
    setSelectResults: (...results: unknown[][]) => {
      selectResults = results;
      selectCallIndex = 0;
    },
    wasDeleteCalled: () => deleteCalled,
    setDeleteWhere: (fn: ReturnType<typeof vi.fn>) => {
      deleteWhereFn = fn;
    },
  };
}

let mockDb: ReturnType<typeof createMockDb>;

vi.mock('@tinyops/db', () => ({
  getDb: vi.fn(() => mockDb.chain),
  users: { email: 'email', id: 'id' },
  passwordResetTokens: {
    userId: 'userId',
    createdAt: 'createdAt',
    used: 'used',
    token: 'token',
  },
}));

vi.mock('@tinyops/email', () => ({
  sendEmail: (...args: unknown[]) => mockSendEmail(...args),
  PasswordReset: vi.fn(),
  OauthLoginHelp: vi.fn(),
}));

vi.mock('drizzle-orm', () => ({
  eq: vi.fn((_col, val) => ({ op: 'eq', val })),
  and: vi.fn((...args: unknown[]) => ({ op: 'and', args })),
  gte: vi.fn((_col, val) => ({ op: 'gte', val })),
}));

function makeRequest(body: Record<string, unknown>, ip = '127.0.0.1') {
  return new NextRequest('http://localhost/api/auth/forgot-password', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-forwarded-for': ip,
    },
    body: JSON.stringify(body),
  });
}

const testUser = {
  id: 'user-1',
  email: 'test@example.com',
  passwordHash: '$2b$12$fake',
  githubId: null,
};

const githubUser = {
  id: 'user-2',
  email: 'github@example.com',
  passwordHash: null,
  githubId: 'gh-123',
};

describe('POST /api/auth/forgot-password', () => {
  let POST: typeof import('./route').POST;

  beforeEach(async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockDb = createMockDb();
    mockSendEmail.mockReset().mockResolvedValue(undefined);
    vi.resetModules();
    const mod = await import('./route');
    POST = mod.POST;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns { success: true } for valid email with existing user', async () => {
    mockDb.setSelectResults([testUser], []);

    const res = await POST(makeRequest({ email: 'test@example.com' }));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ success: true });
  });

  it('sends reset email for user with password', async () => {
    mockDb.setSelectResults([testUser], []);

    await POST(makeRequest({ email: 'test@example.com' }));

    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'test@example.com',
        subject: 'Reset your TinyOps password',
      }),
    );
  });

  it('returns { success: true } for non-existent email (anti-enumeration)', async () => {
    mockDb.setSelectResults([]);

    const res = await POST(
      makeRequest({ email: 'nobody@example.com' }, '10.0.0.1'),
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ success: true });
  });

  it('does not send email for non-existent user', async () => {
    mockDb.setSelectResults([]);

    await POST(makeRequest({ email: 'nobody@example.com' }, '10.0.0.2'));

    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it('returns { success: true } for invalid email format', async () => {
    const res = await POST(makeRequest({ email: 'not-an-email' }, '10.0.0.3'));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ success: true });
  });

  it('sends OauthLoginHelp for GitHub-only account', async () => {
    mockDb.setSelectResults([githubUser], []);

    await POST(makeRequest({ email: 'github@example.com' }, '10.0.0.4'));

    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'github@example.com',
        subject: 'Sign in to TinyOps',
      }),
    );
  });

  it('cleans up token when email send fails', async () => {
    mockDb.setSelectResults([testUser], []);
    mockSendEmail.mockRejectedValueOnce(new Error('Resend API down'));

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await POST(makeRequest({ email: 'test@example.com' }, '10.0.0.5'));

    expect(mockDb.wasDeleteCalled()).toBe(true);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({ success: true });
    consoleSpy.mockRestore();
  });

  it('still returns success when both email and token cleanup fail', async () => {
    mockDb.setSelectResults([testUser], []);
    mockSendEmail.mockRejectedValueOnce(new Error('Resend API down'));
    mockDb.setDeleteWhere(vi.fn().mockRejectedValueOnce(new Error('DB down')));

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await POST(makeRequest({ email: 'test@example.com' }, '10.0.0.6'));

    expect(res.status).toBe(200);
    expect(consoleSpy).toHaveBeenCalledWith(
      '[forgot-password] Reset failed:',
      expect.objectContaining({
        error: 'Resend API down',
      }),
    );
    consoleSpy.mockRestore();
  });

  it('skips email send when per-email rate limit is exceeded', async () => {
    mockDb.setSelectResults([testUser], [{}, {}, {}]);

    await POST(makeRequest({ email: 'test@example.com' }, '10.0.0.7'));

    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it('returns 429 when IP rate limit is exceeded', async () => {
    const uniqueIp = `rate-limit-${Date.now()}`;
    mockDb.setSelectResults([]);

    for (let i = 0; i < 10; i++) {
      mockDb.setSelectResults([]);
      await POST(makeRequest({ email: 'test@example.com' }, uniqueIp));
    }

    const res = await POST(
      makeRequest({ email: 'test@example.com' }, uniqueIp),
    );
    expect(res.status).toBe(429);
    const json = await res.json();
    expect(json).toEqual({ error: 'Too many requests' });
  }, 30000);

  it('logs masked email on error', async () => {
    mockDb.chain.where = vi.fn(() => {
      throw new Error('DB connection lost');
    });

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await POST(makeRequest({ email: 'longname@example.com' }, '10.0.0.8'));

    expect(consoleSpy).toHaveBeenCalledWith(
      '[forgot-password] Reset failed:',
      expect.objectContaining({
        email: expect.stringMatching(/^lo\*+@/),
      }),
    );
    consoleSpy.mockRestore();
  });
});
