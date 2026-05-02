import { expect } from 'vitest';
import { AppException } from '../../common/app-exception';

export async function expectAppException(
  fn: () => Promise<unknown>,
  expected: {
    code: string;
    status?: number;
    message?: RegExp | string;
    recoverable?: boolean;
  },
) {
  try {
    await fn();
    throw new Error('Expected AppException but none was thrown');
  } catch (err) {
    expect(err).toBeInstanceOf(AppException);
    const appErr = err as AppException;
    expect(appErr.code).toBe(expected.code);
    if (expected.status !== undefined)
      expect(appErr.getStatus()).toBe(expected.status);
    if (expected.message !== undefined) {
      if (expected.message instanceof RegExp) {
        expect(appErr.message).toMatch(expected.message);
      } else {
        expect(appErr.message).toBe(expected.message);
      }
    }
    if (expected.recoverable !== undefined)
      expect(appErr.recoverable).toBe(expected.recoverable);
  }
}
