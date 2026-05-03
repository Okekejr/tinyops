import { describe, it, expect } from 'vitest';
import { connectIntegrationSchema, listReposQuerySchema, providerEnum } from './integration-schema';

describe('connectIntegrationSchema', () => {
  it('accepts valid token', () => {
    const result = connectIntegrationSchema.safeParse({ token: 'ghp_abc123' });
    expect(result.success).toBe(true);
  });

  it('rejects completely empty body', () => {
    const result = connectIntegrationSchema.safeParse({});
    expect(result.success).toBe(false);
  });

  it('rejects body with only empty strings', () => {
    const result = connectIntegrationSchema.safeParse({ repo: '' });
    expect(result.success).toBe(false);
  });

  it('preserves unknown fields via passthrough', () => {
    const result = connectIntegrationSchema.safeParse({ token: 'ghp_x', channel: '#general' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toHaveProperty('channel', '#general');
    }
  });

  it('accepts multi-field providers (supabase)', () => {
    const result = connectIntegrationSchema.safeParse({
      projectUrl: 'https://xxx.supabase.co',
      serviceRoleKey: 'eyJ...',
    });
    expect(result.success).toBe(true);
  });
});

describe('listReposQuerySchema', () => {
  it('parses valid numeric page', () => {
    const result = listReposQuerySchema.safeParse({ page: '2', perPage: '50' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(2);
      expect(result.data.perPage).toBe(50);
    }
  });

  it('falls back for invalid page string', () => {
    const result = listReposQuerySchema.safeParse({ page: 'abc' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(1);
      expect(result.data.perPage).toBe(30);
    }
  });

  it('falls back perPage for values over max', () => {
    const result = listReposQuerySchema.safeParse({ perPage: 200 });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.perPage).toBe(30);
    }
  });
});

describe('providerEnum', () => {
  it('accepts known providers', () => {
    expect(providerEnum.safeParse('github').success).toBe(true);
    expect(providerEnum.safeParse('vercel').success).toBe(true);
    expect(providerEnum.safeParse('slack').success).toBe(true);
  });

  it('rejects unknown providers', () => {
    expect(providerEnum.safeParse('unknown').success).toBe(false);
  });
});
