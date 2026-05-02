import { describe, it, expect } from 'vitest';
import { ErrorCode } from './error-codes';
import { ERROR_ACTION_MAP } from './error-actions';

describe('ERROR_ACTION_MAP', () => {
  it('has a mapping for every ErrorCode', () => {
    for (const code of Object.values(ErrorCode)) {
      expect(ERROR_ACTION_MAP[code]).toBeDefined();
    }
  });

  it('maps codes to valid action strings', () => {
    const validActions = new Set([
      'retry',
      'redirect_login',
      'show_upgrade',
      'show_inline',
      'show_field_errors',
      'show_message',
      'auto_retry',
      'force_logout',
    ]);
    for (const action of Object.values(ERROR_ACTION_MAP)) {
      expect(validActions.has(action)).toBe(true);
    }
  });

  it('maps SESSION_EXPIRED to redirect_login', () => {
    expect(ERROR_ACTION_MAP.SESSION_EXPIRED).toBe('redirect_login');
  });

  it('maps PLAN_LIMIT_EXCEEDED to show_upgrade', () => {
    expect(ERROR_ACTION_MAP.PLAN_LIMIT_EXCEEDED).toBe('show_upgrade');
  });

  it('maps RATE_LIMITED to auto_retry', () => {
    expect(ERROR_ACTION_MAP.RATE_LIMITED).toBe('auto_retry');
  });

  it('maps INTERNAL_ERROR to retry', () => {
    expect(ERROR_ACTION_MAP.INTERNAL_ERROR).toBe('retry');
  });
});
