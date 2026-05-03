import { describe, it, expect } from 'vitest';
import { testHealthSchema, deploySafetyConfigSchema, triggerRollbackSchema } from './deploy-safety-schema';

describe('testHealthSchema', () => {
  it('accepts valid HTTPS URL', () => {
    const result = testHealthSchema.safeParse({ url: 'https://example.com/health' });
    expect(result.success).toBe(true);
  });

  it('rejects http:// URL', () => {
    const result = testHealthSchema.safeParse({ url: 'http://example.com/health' });
    expect(result.success).toBe(false);
  });

  it('accepts HTTPS on non-standard port', () => {
    const result = testHealthSchema.safeParse({ url: 'https://example.com:8443/health' });
    expect(result.success).toBe(true);
  });

  it('rejects non-URL string', () => {
    const result = testHealthSchema.safeParse({ url: 'not-a-url' });
    expect(result.success).toBe(false);
  });

  it('rejects empty string', () => {
    const result = testHealthSchema.safeParse({ url: '' });
    expect(result.success).toBe(false);
  });

  it('rejects missing url field', () => {
    const result = testHealthSchema.safeParse({});
    expect(result.success).toBe(false);
  });
});

describe('deploySafetyConfigSchema', () => {
  it('accepts valid config', () => {
    const result = deploySafetyConfigSchema.safeParse({
      healthUrl: 'https://example.com/health',
      checkDelayMinutes: 5,
      deployBranch: 'main',
    });
    expect(result.success).toBe(true);
  });

  it('transforms empty healthUrl to undefined', () => {
    const result = deploySafetyConfigSchema.safeParse({ healthUrl: '' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.healthUrl).toBeUndefined();
    }
  });

  it('strips unknown fields', () => {
    const result = deploySafetyConfigSchema.safeParse({ unknownField: 'dropped' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect((result.data as Record<string, unknown>)['unknownField']).toBeUndefined();
    }
  });
});

describe('triggerRollbackSchema', () => {
  it('accepts valid project name', () => {
    expect(triggerRollbackSchema.safeParse({ project: 'my-project' }).success).toBe(true);
  });

  it('rejects special characters', () => {
    expect(triggerRollbackSchema.safeParse({ project: 'my project!' }).success).toBe(false);
  });

  it('rejects single character names', () => {
    expect(triggerRollbackSchema.safeParse({ project: 'a' }).success).toBe(false);
  });
});
