import { describe, it, expect } from 'vitest';
import { getErrorAction, isRecoverable } from './error-actions';
import { ApiError } from './api-client';

describe('getErrorAction', () => {
  it('returns redirect_login for SESSION_EXPIRED', () => {
    const err = new ApiError('expired', 401, undefined, 'SESSION_EXPIRED');
    expect(getErrorAction(err)).toBe('redirect_login');
  });

  it('returns show_upgrade for PLAN_LIMIT_EXCEEDED', () => {
    const err = new ApiError('limit', 403, undefined, 'PLAN_LIMIT_EXCEEDED');
    expect(getErrorAction(err)).toBe('show_upgrade');
  });

  it('returns auto_retry for RATE_LIMITED', () => {
    const err = new ApiError('rate', 429, undefined, 'RATE_LIMITED');
    expect(getErrorAction(err)).toBe('auto_retry');
  });

  it('returns retry for INTERNAL_ERROR', () => {
    const err = new ApiError('error', 500, undefined, 'INTERNAL_ERROR');
    expect(getErrorAction(err)).toBe('retry');
  });

  it('returns show_field_errors for VALIDATION_FAILED', () => {
    const err = new ApiError('invalid', 400, undefined, 'VALIDATION_FAILED');
    expect(getErrorAction(err)).toBe('show_field_errors');
  });

  it('falls back to status-based for ApiError without code', () => {
    expect(getErrorAction(new ApiError('', 401))).toBe('redirect_login');
    expect(getErrorAction(new ApiError('', 402))).toBe('show_message');
    expect(getErrorAction(new ApiError('', 429))).toBe('auto_retry');
  });

  it('returns retry for non-ApiError', () => {
    expect(getErrorAction(new Error('test'))).toBe('retry');
    expect(getErrorAction('string')).toBe('retry');
  });
});

describe('isRecoverable', () => {
  it('reads recoverable from ApiError', () => {
    expect(isRecoverable(new ApiError('', 403, undefined, 'FORBIDDEN', undefined, false))).toBe(false);
    expect(isRecoverable(new ApiError('', 429, undefined, 'RATE_LIMITED', undefined, true))).toBe(true);
  });

  it('defaults to true for ApiError without recoverable', () => {
    expect(isRecoverable(new ApiError('', 500))).toBe(true);
  });

  it('returns true for non-ApiError', () => {
    expect(isRecoverable(new Error('test'))).toBe(true);
  });
});
