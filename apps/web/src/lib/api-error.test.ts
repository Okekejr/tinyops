import { describe, it, expect } from 'vitest';
import { ApiError } from './api-client';

describe('ApiError', () => {
  it('preserves status property', () => {
    const err = new ApiError('Not found', 404);
    expect(err.status).toBe(404);
  });

  it('preserves message', () => {
    const err = new ApiError('Forbidden', 403);
    expect(err.message).toBe('Forbidden');
  });

  it('is instanceof Error', () => {
    const err = new ApiError('test', 500);
    expect(err instanceof Error).toBe(true);
  });

  it('is instanceof ApiError', () => {
    const err = new ApiError('test', 401);
    expect(err instanceof ApiError).toBe(true);
  });

  it('has name ApiError', () => {
    const err = new ApiError('test', 400);
    expect(err.name).toBe('ApiError');
  });

  it('can be caught as Error', () => {
    try {
      throw new ApiError('test', 422);
    } catch (e) {
      expect(e instanceof Error).toBe(true);
      expect((e as ApiError).status).toBe(422);
    }
  });
});
