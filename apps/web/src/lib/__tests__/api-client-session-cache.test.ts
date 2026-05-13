import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { invalidateSessionCache } from '../api-client';

const mockGetSession = vi.fn();
vi.mock('next-auth/react', () => ({
  getSession: (...args: unknown[]) => mockGetSession(...args),
}));

vi.mock('@/env', () => ({
  env: { NEXT_PUBLIC_API_URL: 'http://localhost:3001' },
}));

describe('session cache', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockGetSession.mockReset();
    invalidateSessionCache();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('calls getSession on first request', async () => {
    mockGetSession.mockResolvedValue({ accessToken: 'tok1' });

    const globalFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ data: 'ok' }),
    });
    global.fetch = globalFetch;

    const { apiClient } = await import('../api-client');
    await apiClient.getOrgStats();

    expect(mockGetSession).toHaveBeenCalledTimes(1);
  });

  it('reuses cached session within TTL', async () => {
    mockGetSession.mockResolvedValue({ accessToken: 'tok1' });

    const globalFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ data: 'ok' }),
    });
    global.fetch = globalFetch;

    const { apiClient } = await import('../api-client');
    await apiClient.getOrgStats();
    await apiClient.getOrgStats();

    expect(mockGetSession).toHaveBeenCalledTimes(1);
  });

  it('fetches fresh session after TTL expires', async () => {
    mockGetSession.mockResolvedValue({ accessToken: 'tok1' });

    const globalFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ data: 'ok' }),
    });
    global.fetch = globalFetch;

    const { apiClient } = await import('../api-client');
    await apiClient.getOrgStats();

    vi.advanceTimersByTime(6_000);
    mockGetSession.mockResolvedValue({ accessToken: 'tok2' });

    await apiClient.getOrgStats();

    expect(mockGetSession).toHaveBeenCalledTimes(2);
  });

  it('invalidateSessionCache forces fresh fetch', async () => {
    mockGetSession.mockResolvedValue({ accessToken: 'tok1' });

    const globalFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ data: 'ok' }),
    });
    global.fetch = globalFetch;

    const { apiClient, invalidateSessionCache: invalidate } = await import('../api-client');
    await apiClient.getOrgStats();

    invalidate();
    mockGetSession.mockResolvedValue({ accessToken: 'tok2' });

    await apiClient.getOrgStats();

    expect(mockGetSession).toHaveBeenCalledTimes(2);
  });

  it('concurrent calls share a single getSession invocation', async () => {
    let resolveSession: ((v: unknown) => void) | null = null;
    mockGetSession.mockImplementation(() => new Promise((r) => { resolveSession = r; }));

    const globalFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ data: 'ok' }),
    });
    global.fetch = globalFetch;

    const { apiClient } = await import('../api-client');
    const p1 = apiClient.getOrgStats();
    const p2 = apiClient.getOrgStats();
    const p3 = apiClient.getOrgStats();

    resolveSession!({ accessToken: 'tok1' });
    await Promise.all([p1, p2, p3]);

    expect(mockGetSession).toHaveBeenCalledTimes(1);
  });
});
