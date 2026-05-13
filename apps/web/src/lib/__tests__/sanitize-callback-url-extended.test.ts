import { describe, it, expect } from 'vitest';
import { sanitizeCallbackUrl } from '../sanitize-callback-url';

describe('Login callback URL sanitization', () => {
  it('allows simple internal path', () => {
    expect(sanitizeCallbackUrl('/dashboard')).toBe('/dashboard');
  });

  it('allows deep internal path with query params', () => {
    expect(sanitizeCallbackUrl('/settings?tab=danger')).toBe('/settings?tab=danger');
  });

  it('allows path with hash', () => {
    expect(sanitizeCallbackUrl('/rules#section')).toBe('/rules#section');
  });

  it('allows root path', () => {
    expect(sanitizeCallbackUrl('/')).toBe('/');
  });

  it('blocks protocol-relative URL', () => {
    expect(sanitizeCallbackUrl('//evil.com')).toBe('/dashboard');
  });

  it('blocks absolute URL with protocol', () => {
    expect(sanitizeCallbackUrl('https://evil.com')).toBe('/dashboard');
  });

  it('blocks javascript: protocol', () => {
    expect(sanitizeCallbackUrl('javascript:alert(1)')).toBe('/dashboard');
  });

  it('blocks backslash-escaped protocol-relative', () => {
    expect(sanitizeCallbackUrl('\\/\\/evil.com')).toBe('/dashboard');
  });

  it('blocks URL-encoded path traversal (/%2F/evil.com)', () => {
    expect(sanitizeCallbackUrl('/%2F/evil.com')).toBe('/dashboard');
  });

  it('allows double-encoded path (browsers don\'t double-decode)', () => {
    // /%252F/evil.com decodes to /%2F/evil.com — starts with / and not //
    // Browsers won't double-decode, so this is a valid internal path
    expect(sanitizeCallbackUrl('/%252F/evil.com')).toBe('/%252F/evil.com');
  });

  it('blocks empty string', () => {
    expect(sanitizeCallbackUrl('')).toBe('/dashboard');
  });

  it('handles null input', () => {
    expect(sanitizeCallbackUrl(null)).toBe('/dashboard');
  });

  it('blocks path starting with // even with valid suffix', () => {
    expect(sanitizeCallbackUrl('//evil.com/dashboard')).toBe('/dashboard');
  });
});
