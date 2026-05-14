import { describe, it, expect, vi, beforeEach } from 'vitest';

function loadEnvModule(envOverrides: Record<string, string | undefined>) {
  vi.resetModules();

  for (const key of Object.keys(process.env)) {
    if (
      key.startsWith('NEXTAUTH_') ||
      key.startsWith('GITHUB_') ||
      key.startsWith('NEXT_PUBLIC_') ||
      key === 'SKIP_ENV_VALIDATION'
    ) {
      delete process.env[key];
    }
  }

  for (const [key, value] of Object.entries(envOverrides)) {
    if (value !== undefined) {
      process.env[key] = value;
    }
  }

  return import('@/env');
}

const REQUIRED_ENV = {
  NEXTAUTH_SECRET: 'test-secret-that-is-long-enough-for-validation',
  NEXTAUTH_URL: 'http://localhost:3000',
  NEXT_PUBLIC_API_URL: 'http://localhost:3001',
};

describe('env validation — required vars', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('throws with formatted [TinyOps] message when NEXTAUTH_SECRET is missing', async () => {
    const { NEXTAUTH_SECRET: _, ...rest } = REQUIRED_ENV;
    await expect(loadEnvModule(rest)).rejects.toThrow('[TinyOps]');
  });

  it('throws with formatted message when NEXTAUTH_URL is missing', async () => {
    const { NEXTAUTH_URL: _, ...rest } = REQUIRED_ENV;
    await expect(loadEnvModule(rest)).rejects.toThrow('[TinyOps]');
  });

  it('throws when NEXTAUTH_URL is not a valid URL', async () => {
    await expect(
      loadEnvModule({ ...REQUIRED_ENV, NEXTAUTH_URL: 'not-a-url' }),
    ).rejects.toThrow('[TinyOps]');
  });

  it('throws when NEXT_PUBLIC_API_URL is missing', async () => {
    const { NEXT_PUBLIC_API_URL: _, ...rest } = REQUIRED_ENV;
    await expect(loadEnvModule(rest)).rejects.toThrow('[TinyOps]');
  });

  it('error message includes .env.example guidance text', async () => {
    const { NEXTAUTH_SECRET: _, ...rest } = REQUIRED_ENV;
    await expect(loadEnvModule(rest)).rejects.toThrow(
      'Copy apps/web/.env.example',
    );
  });

  it('succeeds when only required vars are set (no GitHub, no Stripe)', async () => {
    const mod = await loadEnvModule(REQUIRED_ENV);
    expect(mod.env.NEXTAUTH_SECRET).toBe(REQUIRED_ENV.NEXTAUTH_SECRET);
    expect(mod.env.NEXTAUTH_URL).toBe(REQUIRED_ENV.NEXTAUTH_URL);
  });

  it('succeeds when all vars are set', async () => {
    const mod = await loadEnvModule({
      ...REQUIRED_ENV,
      GITHUB_CLIENT_ID: 'test-id',
      GITHUB_CLIENT_SECRET: 'test-secret',
    });
    expect(mod.env.GITHUB_CLIENT_ID).toBe('test-id');
  });
});

describe('env validation — empty string handling', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('treats NEXTAUTH_SECRET="" as missing (emptyStringAsUndefined)', async () => {
    await expect(
      loadEnvModule({ ...REQUIRED_ENV, NEXTAUTH_SECRET: '' }),
    ).rejects.toThrow('[TinyOps]');
  });

  it('treats GITHUB_CLIENT_ID="" as unset — app starts normally', async () => {
    const mod = await loadEnvModule({
      ...REQUIRED_ENV,
      GITHUB_CLIENT_ID: '',
      GITHUB_CLIENT_SECRET: '',
    });
    expect(mod.env.GITHUB_CLIENT_ID).toBeUndefined();
  });
});

describe('isGitHubOAuthConfigured()', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('returns false when both GitHub vars are undefined', async () => {
    const mod = await loadEnvModule(REQUIRED_ENV);
    expect(mod.isGitHubOAuthConfigured()).toBe(false);
  });

  it('returns true when both GitHub vars are non-empty strings', async () => {
    const mod = await loadEnvModule({
      ...REQUIRED_ENV,
      GITHUB_CLIENT_ID: 'test-id',
      GITHUB_CLIENT_SECRET: 'test-secret',
    });
    expect(mod.isGitHubOAuthConfigured()).toBe(true);
  });

  it('returns false when both GitHub vars are empty strings', async () => {
    const mod = await loadEnvModule({
      ...REQUIRED_ENV,
      GITHUB_CLIENT_ID: '',
      GITHUB_CLIENT_SECRET: '',
    });
    expect(mod.isGitHubOAuthConfigured()).toBe(false);
  });
});

describe('paired validation', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('throws when GITHUB_CLIENT_ID is set without GITHUB_CLIENT_SECRET', async () => {
    await expect(
      loadEnvModule({ ...REQUIRED_ENV, GITHUB_CLIENT_ID: 'test-id' }),
    ).rejects.toThrow('GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET must both be set');
  });

  it('throws when GITHUB_CLIENT_SECRET is set without GITHUB_CLIENT_ID', async () => {
    await expect(
      loadEnvModule({ ...REQUIRED_ENV, GITHUB_CLIENT_SECRET: 'test-secret' }),
    ).rejects.toThrow('GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET must both be set');
  });

  it('error message mentions GitHub OAuth App creation URL', async () => {
    await expect(
      loadEnvModule({ ...REQUIRED_ENV, GITHUB_CLIENT_ID: 'test-id' }),
    ).rejects.toThrow('github.com/settings/developers');
  });
});

describe('skipValidation', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('does not throw when SKIP_ENV_VALIDATION=true even if required vars are missing', async () => {
    const mod = await loadEnvModule({ SKIP_ENV_VALIDATION: 'true' });
    expect(mod.env).toBeDefined();
  });
});
