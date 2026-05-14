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
      delayMinutes: 5,
      deployBranch: 'main',
      vercelProject: 'my-app',
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.delayMinutes).toBe(5);
      expect(result.data.vercelProject).toBe('my-app');
    }
  });

  it('preserves all frontend fields through validation', () => {
    const frontendPayload = {
      healthUrl: 'https://app.vercel.app/api/health',
      delayMinutes: 10,
      deployBranch: 'main',
      vercelProject: 'my-production-app',
    };
    const result = deploySafetyConfigSchema.safeParse(frontendPayload);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toMatchObject(frontendPayload);
    }
  });

  it('transforms empty healthUrl to undefined', () => {
    const result = deploySafetyConfigSchema.safeParse({ healthUrl: '' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.healthUrl).toBeUndefined();
    }
  });

  it('accepts config with slackChannel', () => {
    const result = deploySafetyConfigSchema.safeParse({
      slackChannel: 'deployments',
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.slackChannel).toBe('deployments');
    }
  });

  it('coerces string delayMinutes to number', () => {
    const result = deploySafetyConfigSchema.safeParse({ delayMinutes: '10' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.delayMinutes).toBe(10);
    }
  });

  it('rejects delayMinutes below 1', () => {
    const result = deploySafetyConfigSchema.safeParse({ delayMinutes: 0 });
    expect(result.success).toBe(false);
  });

  it('rejects delayMinutes above 30', () => {
    const result = deploySafetyConfigSchema.safeParse({ delayMinutes: 31 });
    expect(result.success).toBe(false);
  });

  it('rejects unknown fields', () => {
    const result = deploySafetyConfigSchema.safeParse({ unknownField: 'dropped' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toContain('Unrecognized key');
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
