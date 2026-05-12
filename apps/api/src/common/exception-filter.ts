import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Response, Request } from 'express';
import { randomUUID } from 'crypto';
import { logger } from './logger';
import type { ErrorCode, ApiErrorResponse } from '@tinyops/shared';
import { AppException } from './app-exception';
import { isTransientDbError } from './utils/db-retry';

// Maps legacy NestJS exceptions (without explicit code) to error codes based on HTTP status.
// 401 → SESSION_EXPIRED assumes all 401s are session/token issues (single consumer: frontend session auth).
const STATUS_TO_CODE: Record<number, ErrorCode> = {
  400: 'VALIDATION_FAILED',
  401: 'SESSION_EXPIRED',
  402: 'PAYMENT_REQUIRED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  410: 'GONE',
  429: 'RATE_LIMITED',
  503: 'SERVICE_UNAVAILABLE',
};

const NON_RECOVERABLE_CODES: Set<ErrorCode> = new Set([
  'SESSION_EXPIRED',
  'FORBIDDEN',
  'NOT_FOUND',
  'GONE',
]);

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const requestId = randomUUID().replace(/-/g, '').slice(0, 8);

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'An unexpected error occurred';
    let code: ErrorCode = 'INTERNAL_ERROR';
    let details: Record<string, unknown> | undefined;
    let recoverable = true;

    if (exception instanceof AppException) {
      status = exception.getStatus();
      message = exception.message;
      code = exception.code;
      recoverable = exception.recoverable;
      details = exception.errorDetails;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
      } else if (typeof body === 'object' && body !== null) {
        const obj = body as Record<string, unknown>;
        message = (obj.message as string) ?? message;
        details = (obj.errors ?? obj.details) as Record<string, unknown> | undefined;
      }
      code = STATUS_TO_CODE[status] ?? 'INTERNAL_ERROR';
      recoverable = !NON_RECOVERABLE_CODES.has(code);
    } else if (exception instanceof Error) {
      if (isTransientDbError(exception)) {
        status = HttpStatus.SERVICE_UNAVAILABLE;
        message = 'Service temporarily unavailable. Please try again in a moment.';
        code = 'SERVICE_UNAVAILABLE';
        recoverable = true;
        logger.warn({ err: exception, path: request.url, requestId }, 'Transient DB error surfaced to client');
      } else {
        logger.error({ err: exception, path: request.url, requestId }, 'Unhandled exception');
      }
    }

    let recoveryHint: string | undefined;
    let recoveryUrl: string | undefined;
    if (exception instanceof AppException) {
      recoveryHint = exception.recoveryHint;
      recoveryUrl = exception.recoveryUrl;
    }

    const body: ApiErrorResponse = {
      statusCode: status,
      message,
      code,
      recoverable,
      ...(details ? { details } : {}),
      requestId,
      timestamp: new Date().toISOString(),
      path: request.url,
      ...(recoveryHint ? { recoveryHint } : {}),
      ...(recoveryUrl ? { recoveryUrl } : {}),
    };

    if (exception instanceof AppException && exception.errorDetails?.retryAfter) {
      response.setHeader('Retry-After', String(exception.errorDetails.retryAfter));
    }

    response.status(status).json(body);
  }
}
