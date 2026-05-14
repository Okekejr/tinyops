import { expect } from 'vitest';
import { HttpException } from '@nestjs/common';

export async function expectHttpException(
  fn: () => Promise<unknown>,
  expected: { status: number; message?: string },
) {
  try {
    await fn();
    throw new Error('Expected HttpException but none was thrown');
  } catch (err) {
    expect(err).toBeInstanceOf(HttpException);
    const httpErr = err as HttpException;
    expect(httpErr.getStatus()).toBe(expected.status);
    if (expected.message) expect(httpErr.message).toBe(expected.message);
  }
}
