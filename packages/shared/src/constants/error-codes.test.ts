import { describe, it, expect } from 'vitest';
import { ErrorCode } from './error-codes';

describe('ErrorCode', () => {
  it('has all expected codes', () => {
    expect(ErrorCode.VALIDATION_FAILED).toBe('VALIDATION_FAILED');
    expect(ErrorCode.SESSION_EXPIRED).toBe('SESSION_EXPIRED');
    expect(ErrorCode.FORBIDDEN).toBe('FORBIDDEN');
    expect(ErrorCode.PLAN_LIMIT_EXCEEDED).toBe('PLAN_LIMIT_EXCEEDED');
    expect(ErrorCode.PAYMENT_REQUIRED).toBe('PAYMENT_REQUIRED');
    expect(ErrorCode.NOT_FOUND).toBe('NOT_FOUND');
    expect(ErrorCode.CONFLICT).toBe('CONFLICT');
    expect(ErrorCode.GONE).toBe('GONE');
    expect(ErrorCode.RATE_LIMITED).toBe('RATE_LIMITED');
    expect(ErrorCode.INTERNAL_ERROR).toBe('INTERNAL_ERROR');
    expect(ErrorCode.SERVICE_UNAVAILABLE).toBe('SERVICE_UNAVAILABLE');
    expect(ErrorCode.WEBHOOK_SIGNATURE_MISSING).toBe('WEBHOOK_SIGNATURE_MISSING');
    expect(ErrorCode.WEBHOOK_SIGNATURE_INVALID).toBe('WEBHOOK_SIGNATURE_INVALID');
    expect(ErrorCode.ORG_MEMBERSHIP_REVOKED).toBe('ORG_MEMBERSHIP_REVOKED');
    expect(ErrorCode.CONFIG_VALIDATION_FAILED).toBe('CONFIG_VALIDATION_FAILED');
  });

  it('has unique values with no duplicates', () => {
    const values = Object.values(ErrorCode);
    expect(new Set(values).size).toBe(values.length);
  });

  it('contains exactly 21 codes', () => {
    expect(Object.keys(ErrorCode)).toHaveLength(21);
  });
});
