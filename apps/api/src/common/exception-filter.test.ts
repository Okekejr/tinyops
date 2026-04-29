import { describe, it, expect, vi } from 'vitest';
import { GlobalExceptionFilter } from './exception-filter';
import { HttpException, HttpStatus, ArgumentsHost } from '@nestjs/common';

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

describe('GlobalExceptionFilter', () => {
  const filter = new GlobalExceptionFilter();

  it('handles HttpException with correct status and message', () => {
    const { host, response } = createMockHost();
    filter.catch(new HttpException('Not found', HttpStatus.NOT_FOUND), host);
    expect(response.status).toHaveBeenCalledWith(404);
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 404,
      message: 'Not found',
      path: '/api/test',
    }));
  });

  it('handles HttpException with object response', () => {
    const { host, response } = createMockHost();
    filter.catch(
      new HttpException({ message: 'Validation failed', errors: ['name required'] }, HttpStatus.BAD_REQUEST),
      host,
    );
    expect(response.status).toHaveBeenCalledWith(400);
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 400,
      message: 'Validation failed',
      details: ['name required'],
    }));
  });

  it('handles generic Error as 500 with sanitized message and requestId', () => {
    const { host, response } = createMockHost();
    filter.catch(new Error('Something broke'), host);
    expect(response.status).toHaveBeenCalledWith(500);
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 500,
      message: 'An unexpected error occurred',
    }));
    const body = response.json.mock.calls[0][0];
    expect(body.details).toBeDefined();
    expect(body.details.requestId).toMatch(/^[0-9a-f]{8}$/);
  });

  it('handles non-Error thrown values', () => {
    const { host, response } = createMockHost();
    filter.catch('string error', host);
    expect(response.status).toHaveBeenCalledWith(500);
  });

  it('includes timestamp in response', () => {
    const { host, response } = createMockHost();
    filter.catch(new Error('test'), host);
    const body = response.json.mock.calls[0][0];
    expect(body.timestamp).toBeDefined();
    expect(new Date(body.timestamp).getTime()).not.toBeNaN();
  });
});
