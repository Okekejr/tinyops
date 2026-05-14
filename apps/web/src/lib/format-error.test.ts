import { describe, it, expect } from 'vitest';
import { formatErrorForUser, formatError } from './format-error';
import { ApiError } from './api-client';

describe('formatErrorForUser', () => {
  describe('code-based branching', () => {
    it('returns rich message for PLAN_LIMIT_EXCEEDED with details', () => {
      const err = new ApiError('limit', 403, { resource: 'rules', used: 5, limit: 5 }, 'PLAN_LIMIT_EXCEEDED');
      expect(formatErrorForUser(err)).toBe('Rules limit reached');
    });

    it('returns fallback for PLAN_LIMIT_EXCEEDED without details', () => {
      const err = new ApiError('limit', 403, undefined, 'PLAN_LIMIT_EXCEEDED');
      expect(formatErrorForUser(err)).toBe('Plan limit reached');
    });

    it('returns countdown for RATE_LIMITED with retryAfterMs', () => {
      const err = new ApiError('rate', 429, { retryAfterMs: 30000 }, 'RATE_LIMITED');
      expect(formatErrorForUser(err)).toBe('Rate limit reached. Try again in 30s.');
    });

    it('returns generic for RATE_LIMITED without retryAfterMs', () => {
      const err = new ApiError('rate', 429, undefined, 'RATE_LIMITED');
      expect(formatErrorForUser(err)).toBe('Rate limit reached. Try again in a moment.');
    });

    it('includes requestId ref for INTERNAL_ERROR', () => {
      const err = new ApiError('error', 500, undefined, 'INTERNAL_ERROR', 'abc12345');
      expect(formatErrorForUser(err)).toContain('ref: abc12345');
    });

    it('returns session expired for SESSION_EXPIRED', () => {
      const err = new ApiError('expired', 401, undefined, 'SESSION_EXPIRED');
      expect(formatErrorForUser(err)).toBe('Session expired');
    });

    it('returns validation message for VALIDATION_FAILED', () => {
      const err = new ApiError('Name is required', 400, undefined, 'VALIDATION_FAILED');
      expect(formatErrorForUser(err)).toBe('Name is required');
    });

    it('returns server message for NOT_FOUND when present', () => {
      const err = new ApiError('Execution not found.', 404, undefined, 'NOT_FOUND');
      expect(formatErrorForUser(err)).toBe('Execution not found.');
    });

    it('returns fallback for NOT_FOUND without message', () => {
      const err = new ApiError('', 404, undefined, 'NOT_FOUND');
      expect(formatErrorForUser(err)).toBe('Resource not found.');
    });
  });

  describe('status-based fallback', () => {
    it('handles 500 without code', () => {
      const err = new ApiError('broke', 500);
      expect(formatErrorForUser(err)).toBe('Server error. Try again.');
    });

    it('handles 500 with requestId', () => {
      const err = new ApiError('broke', 500, undefined, undefined, 'ref123');
      expect(formatErrorForUser(err)).toContain('ref: ref123');
    });

    it('handles 401 without code', () => {
      const err = new ApiError('unauth', 401);
      expect(formatErrorForUser(err)).toBe('Session expired');
    });

    it('handles 402 without code', () => {
      const err = new ApiError('pay', 402);
      expect(formatErrorForUser(err)).toBe('Plan limit reached');
    });

    it('handles 409 without code', () => {
      const err = new ApiError('Already exists', 409);
      expect(formatErrorForUser(err)).toBe('Already exists');
    });

    it('handles 429 without code', () => {
      const err = new ApiError('slow', 429);
      expect(formatErrorForUser(err)).toBe('Rate limit reached. Try again in a moment.');
    });
  });

  describe('network errors', () => {
    it('handles TypeError with fetch', () => {
      expect(formatErrorForUser(new TypeError('fetch failed'))).toContain('server');
    });

    it('handles Failed to fetch', () => {
      expect(formatErrorForUser(new Error('Failed to fetch'))).toContain('server');
    });
  });

  it('passes through string errors directly', () => {
    expect(formatErrorForUser('random')).toBe('random');
  });

  it('truncates long string errors at 200 chars', () => {
    const longMsg = 'a'.repeat(250);
    expect(formatErrorForUser(longMsg)).toBe('a'.repeat(200) + '…');
  });

  it('returns generic for non-string non-Error unknown errors', () => {
    expect(formatErrorForUser(42)).toBe('Unexpected error. Try again.');
    expect(formatErrorForUser(null)).toBe('Unexpected error. Try again.');
    expect(formatErrorForUser(undefined)).toBe('Unexpected error. Try again.');
  });
});

describe('formatError', () => {
  describe('VALIDATION_FAILED with fields', () => {
    it('shows single field with humanized name', () => {
      const err = new ApiError('Validation failed', 400, { fields: { pageSize: 'Must be positive' } }, 'VALIDATION_FAILED');
      const result = formatError(err);
      expect(result.message).toBe('page size: Must be positive');
      expect(result.description).toBeUndefined();
    });

    it('shows two fields with description', () => {
      const err = new ApiError('Validation failed', 400, { fields: { page: 'Must be positive', pageSize: 'Must be between 1 and 100' } }, 'VALIDATION_FAILED');
      const result = formatError(err);
      expect(result.message).toBe('page: Must be positive');
      expect(result.description).toBe('page size: Must be between 1 and 100');
    });

    it('shows overflow count for 3+ fields', () => {
      const err = new ApiError('Validation failed', 400, { fields: { name: 'Required', email: 'Invalid format', password: 'Too short', confirmPassword: 'Must match', phone: 'Invalid' } }, 'VALIDATION_FAILED');
      const result = formatError(err);
      expect(result.message).toBe('name: Required');
      expect(result.description).toBe('email: Invalid format (+3 more)');
    });

    it('shows _root errors without field prefix', () => {
      const err = new ApiError('Validation failed', 400, { fields: { _root: 'At least one field required' } }, 'VALIDATION_FAILED');
      const result = formatError(err);
      expect(result.message).toBe('At least one field required');
    });

    it('humanizes camelCase field names', () => {
      const err = new ApiError('Validation failed', 400, { fields: { currentPassword: 'Required' } }, 'VALIDATION_FAILED');
      const result = formatError(err);
      expect(result.message).toBe('current password: Required');
    });

    it('falls back to e.message for empty fields', () => {
      const err = new ApiError('Something went wrong', 400, { fields: {} }, 'VALIDATION_FAILED');
      const result = formatError(err);
      expect(result.message).toBe('Something went wrong');
    });
  });

  it('returns FormattedError object with description for SESSION_EXPIRED', () => {
    const err = new ApiError('expired', 401, undefined, 'SESSION_EXPIRED');
    const result = formatError(err);
    expect(result.message).toBe('Session expired');
    expect(result.description).toBe('Sign in again to continue.');
    expect(result.persistent).toBe(true);
  });

  it('returns FormattedError with details for PLAN_LIMIT_EXCEEDED', () => {
    const err = new ApiError('limit', 403, { resource: 'rules', used: 5, limit: 5 }, 'PLAN_LIMIT_EXCEEDED');
    const result = formatError(err);
    expect(result.message).toBe('Rules limit reached');
    expect(result.description).toContain('5/5');
    expect(result.persistent).toBe(true);
  });

  describe('recovery fields', () => {
    it('includes recoveryUrl in output when ApiError has it', () => {
      const err = new ApiError('Not found', 404, undefined, 'NOT_FOUND', undefined, false, undefined, '/integrations');
      const result = formatError(err);
      expect(result.recoveryUrl).toBe('/integrations');
    });

    it('uses recoveryHint as description fallback when no CODE_MESSAGES description exists', () => {
      const err = new ApiError('Not found', 404, undefined, 'NOT_FOUND', undefined, false, 'Connect your integration.', '/integrations');
      const result = formatError(err);
      expect(result.description).toBe('Connect your integration.');
    });

    it('does NOT override existing CODE_MESSAGES description with recoveryHint', () => {
      const err = new ApiError('limit', 403, { resource: 'rules', used: 5, limit: 5 }, 'PLAN_LIMIT_EXCEEDED', undefined, undefined, 'Upgrade your plan.', '/settings?tab=billing');
      const result = formatError(err);
      expect(result.description).toContain('5/5');
      expect(result.description).not.toBe('Upgrade your plan.');
      expect(result.recoveryUrl).toBe('/settings?tab=billing');
    });

    it('handles missing recoveryHint gracefully (no undefined in output)', () => {
      const err = new ApiError('error', 500, undefined, 'INTERNAL_ERROR');
      const result = formatError(err);
      expect(result.description).toBeUndefined();
      expect(result.recoveryUrl).toBeUndefined();
    });
  });
});
