import { describe, it, expect, vi } from 'vitest';
import { GlobalExceptionFilter } from './exception-filter';
import { HttpException, HttpStatus, ArgumentsHost } from '@nestjs/common';
import { AppException } from './app-exception';

function createMockHost(): { host: ArgumentsHost; response: { status: ReturnType<typeof vi.fn>; json: ReturnType<typeof vi.fn> } } {
  const json = vi.fn();
  const status = vi.fn().mockReturnValue({ json });
  return {
    host: {
      switchToHttp: () => ({
        getResponse: () => ({ status }),
        getRequest: () => ({ url: '/api/test' }),
      }),
    } as unknown as ArgumentsHost,
    response: { status, json },
  };
}

function getBody(response: { json: ReturnType<typeof vi.fn> }) {
  return response.json.mock.calls[0][0];
}

describe('GlobalExceptionFilter', () => {
  const filter = new GlobalExceptionFilter();

  it('handles HttpException with correct status and message', () => {
    const { host, response } = createMockHost();
    filter.catch(new HttpException('Not found', HttpStatus.NOT_FOUND), host);
    expect(response.status).toHaveBeenCalledWith(404);
    const body = getBody(response);
    expect(body.statusCode).toBe(404);
    expect(body.message).toBe('Not found');
    expect(body.path).toBe('/api/test');
    expect(body.code).toBe('NOT_FOUND');
    expect(body.recoverable).toBe(false);
  });

  it('handles HttpException with object response', () => {
    const { host, response } = createMockHost();
    filter.catch(
      new HttpException({ message: 'Validation failed', errors: { name: 'required' } }, HttpStatus.BAD_REQUEST),
      host,
    );
    expect(response.status).toHaveBeenCalledWith(400);
    const body = getBody(response);
    expect(body.statusCode).toBe(400);
    expect(body.message).toBe('Validation failed');
    expect(body.details).toEqual({ name: 'required' });
    expect(body.code).toBe('VALIDATION_FAILED');
  });

  it('handles generic Error as 500 with sanitized message and requestId', () => {
    const { host, response } = createMockHost();
    filter.catch(new Error('Something broke'), host);
    expect(response.status).toHaveBeenCalledWith(500);
    const body = getBody(response);
    expect(body.statusCode).toBe(500);
    expect(body.message).toBe('An unexpected error occurred');
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(body.recoverable).toBe(true);
  });

  it('handles non-Error thrown values', () => {
    const { host, response } = createMockHost();
    filter.catch('string error', host);
    expect(response.status).toHaveBeenCalledWith(500);
    const body = getBody(response);
    expect(body.code).toBe('INTERNAL_ERROR');
  });

  it('includes timestamp in response', () => {
    const { host, response } = createMockHost();
    filter.catch(new Error('test'), host);
    const body = getBody(response);
    expect(body.timestamp).toBeDefined();
    expect(new Date(body.timestamp).getTime()).not.toBeNaN();
  });

  it('generates requestId as 8-char hex on ALL responses', () => {
    const scenarios = [
      new HttpException('test', HttpStatus.BAD_REQUEST),
      new HttpException('test', HttpStatus.NOT_FOUND),
      new Error('unhandled'),
      'string thrown',
    ];
    for (const exception of scenarios) {
      const { host, response } = createMockHost();
      filter.catch(exception, host);
      const body = getBody(response);
      expect(body.requestId).toMatch(/^[0-9a-f]{8}$/);
    }
  });

  it('handles AppException with explicit code and recoverable', () => {
    const { host, response } = createMockHost();
    filter.catch(
      new AppException({
        code: 'PLAN_LIMIT_EXCEEDED',
        message: 'Rule limit reached',
        status: HttpStatus.FORBIDDEN,
        details: { resource: 'rules', used: 5, limit: 5 },
        recoverable: true,
      }),
      host,
    );
    expect(response.status).toHaveBeenCalledWith(403);
    const body = getBody(response);
    expect(body.code).toBe('PLAN_LIMIT_EXCEEDED');
    expect(body.message).toBe('Rule limit reached');
    expect(body.recoverable).toBe(true);
    expect(body.details).toEqual({ resource: 'rules', used: 5, limit: 5 });
    expect(body.requestId).toMatch(/^[0-9a-f]{8}$/);
  });

  it('handles AppException with recoverable: false', () => {
    const { host, response } = createMockHost();
    filter.catch(
      new AppException({
        code: 'NOT_FOUND',
        message: 'Rule not found',
        status: HttpStatus.NOT_FOUND,
        recoverable: false,
      }),
      host,
    );
    const body = getBody(response);
    expect(body.recoverable).toBe(false);
  });

  it('derives recoverable from NON_RECOVERABLE_CODES for legacy exceptions', () => {
    const nonRecoverable = [
      { status: HttpStatus.UNAUTHORIZED, code: 'SESSION_EXPIRED' },
      { status: HttpStatus.FORBIDDEN, code: 'FORBIDDEN' },
      { status: HttpStatus.NOT_FOUND, code: 'NOT_FOUND' },
      { status: HttpStatus.GONE, code: 'GONE' },
    ];
    for (const { status, code } of nonRecoverable) {
      const { host, response } = createMockHost();
      filter.catch(new HttpException('test', status), host);
      const body = getBody(response);
      expect(body.code).toBe(code);
      expect(body.recoverable).toBe(false);
    }

    const recoverable = [
      { status: HttpStatus.BAD_REQUEST, code: 'VALIDATION_FAILED' },
      { status: HttpStatus.CONFLICT, code: 'CONFLICT' },
      { status: HttpStatus.TOO_MANY_REQUESTS, code: 'RATE_LIMITED' },
    ];
    for (const { status, code } of recoverable) {
      const { host, response } = createMockHost();
      filter.catch(new HttpException('test', status), host);
      const body = getBody(response);
      expect(body.code).toBe(code);
      expect(body.recoverable).toBe(true);
    }
  });

  it('derives code from STATUS_TO_CODE for legacy HttpExceptions', () => {
    const mapping: [number, string][] = [
      [400, 'VALIDATION_FAILED'],
      [401, 'SESSION_EXPIRED'],
      [402, 'PAYMENT_REQUIRED'],
      [403, 'FORBIDDEN'],
      [404, 'NOT_FOUND'],
      [409, 'CONFLICT'],
      [410, 'GONE'],
      [429, 'RATE_LIMITED'],
    ];
    for (const [status, expectedCode] of mapping) {
      const { host, response } = createMockHost();
      filter.catch(new HttpException('test', status), host);
      const body = getBody(response);
      expect(body.code).toBe(expectedCode);
    }
  });

  it('falls back to INTERNAL_ERROR for unmapped status codes', () => {
    const { host, response } = createMockHost();
    filter.catch(new HttpException('test', 418), host);
    const body = getBody(response);
    expect(body.code).toBe('INTERNAL_ERROR');
  });

  describe('recovery fields', () => {
    it('includes recoveryHint in HTTP response when AppException has it', () => {
      const { host, response } = createMockHost();
      filter.catch(
        new AppException({ code: 'NOT_FOUND', message: 'Not found', status: 404, recoveryHint: 'Connect integration.' }),
        host,
      );
      const body = getBody(response);
      expect(body.recoveryHint).toBe('Connect integration.');
    });

    it('includes recoveryUrl in HTTP response when AppException has it', () => {
      const { host, response } = createMockHost();
      filter.catch(
        new AppException({ code: 'NOT_FOUND', message: 'Not found', status: 404, recoveryUrl: '/integrations' }),
        host,
      );
      const body = getBody(response);
      expect(body.recoveryUrl).toBe('/integrations');
    });

    it('omits recovery fields from HTTP response when AppException does not have them', () => {
      const { host, response } = createMockHost();
      filter.catch(
        new AppException({ code: 'FORBIDDEN', message: 'Forbidden', status: 403 }),
        host,
      );
      const body = getBody(response);
      expect(body.recoveryHint).toBeUndefined();
      expect(body.recoveryUrl).toBeUndefined();
    });
  });
});
