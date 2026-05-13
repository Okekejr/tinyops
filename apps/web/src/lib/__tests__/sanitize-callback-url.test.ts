import { describe, it, expect } from 'vitest';
import { sanitizeCallbackUrl } from '../sanitize-callback-url';

describe('sanitizeCallbackUrl', () => {
  it('passes valid relative paths unchanged', () => {
    expect(sanitizeCallbackUrl('/dashboard')).toBe('/dashboard');
    expect(sanitizeCallbackUrl('/org/settings/billing')).toBe('/org/settings/billing');
    expect(sanitizeCallbackUrl('/rules/123')).toBe('/rules/123');
  });

  it('preserves query params on valid paths', () => {
    expect(sanitizeCallbackUrl('/dashboard?tab=rules')).toBe('/dashboard?tab=rules');
    expect(sanitizeCallbackUrl('/settings?section=profile&highlight=name')).toBe('/settings?section=profile&highlight=name');
  });

  it('returns /dashboard for null/undefined/empty', () => {
    expect(sanitizeCallbackUrl(null)).toBe('/dashboard');
    expect(sanitizeCallbackUrl(undefined)).toBe('/dashboard');
    expect(sanitizeCallbackUrl('')).toBe('/dashboard');
  });

  it('rejects absolute URLs', () => {
    expect(sanitizeCallbackUrl('https://evil.com')).toBe('/dashboard');
    expect(sanitizeCallbackUrl('http://evil.com/path')).toBe('/dashboard');
  });

  it('rejects protocol-relative URLs', () => {
    expect(sanitizeCallbackUrl('//evil.com')).toBe('/dashboard');
    expect(sanitizeCallbackUrl('//evil.com/path')).toBe('/dashboard');
  });

  it('rejects backslash paths', () => {
    expect(sanitizeCallbackUrl('/\\evil.com')).toBe('/dashboard');
    expect(sanitizeCallbackUrl('/path\\to\\evil')).toBe('/dashboard');
  });

  it('rejects encoded double slashes', () => {
    expect(sanitizeCallbackUrl('/%2F/evil.com')).toBe('/dashboard');
    expect(sanitizeCallbackUrl('/%2f/evil.com')).toBe('/dashboard');
  });

  it('rejects CRLF injection', () => {
    expect(sanitizeCallbackUrl('/%0d%0aLocation:%20evil.com')).toBe('/dashboard');
    expect(sanitizeCallbackUrl('/path%0d%0a')).toBe('/dashboard');
  });

  it('rejects javascript: protocol', () => {
    expect(sanitizeCallbackUrl('/javascript:alert(1)')).toBe('/dashboard');
  });

  it('rejects data: protocol', () => {
    expect(sanitizeCallbackUrl('/data:text/html,<script>alert(1)</script>')).toBe('/dashboard');
  });

  it('rejects vbscript: protocol', () => {
    expect(sanitizeCallbackUrl('/vbscript:alert(1)')).toBe('/dashboard');
  });

  it('allows paths with @ (valid for route params)', () => {
    expect(sanitizeCallbackUrl('/users/@okeke')).toBe('/users/@okeke');
  });

  it('rejects malformed percent-encoding', () => {
    expect(sanitizeCallbackUrl('/%ZZ')).toBe('/dashboard');
  });
});
