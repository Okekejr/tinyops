import { describe, it, expect } from 'vitest';
import { HttpException, HttpStatus } from '@nestjs/common';
import { AppException } from './app-exception';

describe('AppException', () => {
  it('sets code, status, message, and details', () => {
    const err = new AppException({
      code: 'PLAN_LIMIT_EXCEEDED',
      message: 'Rule limit reached',
      status: HttpStatus.FORBIDDEN,
      details: { resource: 'rules', used: 5, limit: 5 },
    });
    expect(err.code).toBe('PLAN_LIMIT_EXCEEDED');
    expect(err.getStatus()).toBe(403);
    expect(err.message).toBe('Rule limit reached');
    expect(err.errorDetails).toEqual({ resource: 'rules', used: 5, limit: 5 });
  });

  it('defaults recoverable to true', () => {
    const err = new AppException({
      code: 'VALIDATION_FAILED',
      message: 'Invalid input',
      status: HttpStatus.BAD_REQUEST,
    });
    expect(err.recoverable).toBe(true);
  });

  it('respects explicit recoverable: false', () => {
    const err = new AppException({
      code: 'NOT_FOUND',
      message: 'Not found',
      status: HttpStatus.NOT_FOUND,
      recoverable: false,
    });
    expect(err.recoverable).toBe(false);
  });

  it('extends HttpException', () => {
    const err = new AppException({
      code: 'INTERNAL_ERROR',
      message: 'Server error',
      status: HttpStatus.INTERNAL_SERVER_ERROR,
    });
    expect(err).toBeInstanceOf(HttpException);
    expect(err).toBeInstanceOf(AppException);
  });

  it('errorDetails is undefined when not provided', () => {
    const err = new AppException({
      code: 'FORBIDDEN',
      message: 'Not allowed',
      status: HttpStatus.FORBIDDEN,
    });
    expect(err.errorDetails).toBeUndefined();
  });

  describe('recovery fields', () => {
    it('exposes recoveryHint and recoveryUrl as instance properties', () => {
      const err = new AppException({
        code: 'NOT_FOUND',
        message: 'Not found',
        status: HttpStatus.NOT_FOUND,
        recoveryHint: 'Connect your integration.',
        recoveryUrl: '/integrations',
      });
      expect(err.recoveryHint).toBe('Connect your integration.');
      expect(err.recoveryUrl).toBe('/integrations');
    });

    it('includes recoveryHint in response body when provided', () => {
      const err = new AppException({
        code: 'NOT_FOUND',
        message: 'Not found',
        status: HttpStatus.NOT_FOUND,
        recoveryHint: 'Reconnect.',
      });
      const body = err.getResponse() as Record<string, unknown>;
      expect(body.recoveryHint).toBe('Reconnect.');
    });

    it('includes recoveryUrl in response body when provided', () => {
      const err = new AppException({
        code: 'NOT_FOUND',
        message: 'Not found',
        status: HttpStatus.NOT_FOUND,
        recoveryUrl: '/integrations',
      });
      const body = err.getResponse() as Record<string, unknown>;
      expect(body.recoveryUrl).toBe('/integrations');
    });

    it('omits recoveryHint from response body when not provided', () => {
      const err = new AppException({
        code: 'FORBIDDEN',
        message: 'Forbidden',
        status: HttpStatus.FORBIDDEN,
      });
      expect(err.recoveryHint).toBeUndefined();
      expect(err.recoveryUrl).toBeUndefined();
      const body = err.getResponse() as Record<string, unknown>;
      expect(body.recoveryHint).toBeUndefined();
    });
  });
});
