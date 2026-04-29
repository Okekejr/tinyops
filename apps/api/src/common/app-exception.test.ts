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
});
