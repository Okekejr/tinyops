import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { isInternalPath, recoveryLabelFromPath } from './error-toast';

describe('isInternalPath', () => {
  it('accepts relative paths starting with /', () => {
    expect(isInternalPath('/integrations')).toBe(true);
    expect(isInternalPath('/settings?tab=billing')).toBe(true);
    expect(isInternalPath('/')).toBe(true);
  });

  it('rejects full external URLs like https://evil.com', () => {
    expect(isInternalPath('https://evil.com')).toBe(false);
    expect(isInternalPath('http://evil.com/path')).toBe(false);
  });

  it('rejects protocol-relative URLs like //evil.com', () => {
    expect(isInternalPath('//evil.com')).toBe(false);
    expect(isInternalPath('///evil.com')).toBe(false);
  });

  it('rejects backslash-prefixed paths (browser normalization bypass)', () => {
    expect(isInternalPath('/\\evil.com')).toBe(false);
    expect(isInternalPath('\\evil.com')).toBe(false);
  });

  it('rejects empty strings and non-slash-prefixed paths', () => {
    expect(isInternalPath('')).toBe(false);
    expect(isInternalPath('evil.com')).toBe(false);
    expect(isInternalPath('javascript:alert(1)')).toBe(false);
  });
});

describe('recoveryLabelFromPath', () => {
  it('returns "Upgrade plan" for billing paths', () => {
    expect(recoveryLabelFromPath('/settings?tab=billing')).toBe('Upgrade plan');
  });

  it('returns "Go to Integrations" for integration paths', () => {
    expect(recoveryLabelFromPath('/integrations')).toBe('Go to Integrations');
  });

  it('returns "Go to Settings" for settings paths', () => {
    expect(recoveryLabelFromPath('/settings?tab=team')).toBe('Go to Settings');
  });

  it('returns "View details" for unknown paths', () => {
    expect(recoveryLabelFromPath('/rules')).toBe('View details');
    expect(recoveryLabelFromPath('/dashboard')).toBe('View details');
  });
});
