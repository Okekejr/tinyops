import { HttpException, HttpStatus } from '@nestjs/common';
import type { ErrorCode } from '@tinyops/shared';

interface AppExceptionOptions {
  code: ErrorCode;
  message: string;
  status: HttpStatus;
  details?: Record<string, unknown>;
  recoverable?: boolean;
}

export class AppException extends HttpException {
  readonly code: ErrorCode;
  readonly recoverable: boolean;
  readonly errorDetails?: Record<string, unknown>;

  constructor(opts: AppExceptionOptions) {
    super(
      { message: opts.message, code: opts.code, details: opts.details, recoverable: opts.recoverable ?? true },
      opts.status,
    );
    this.code = opts.code;
    this.recoverable = opts.recoverable ?? true;
    this.errorDetails = opts.details;
  }
}
