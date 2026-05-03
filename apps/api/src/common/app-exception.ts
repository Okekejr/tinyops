import { HttpException, HttpStatus } from '@nestjs/common';
import type { ErrorCode } from '@tinyops/shared';

interface AppExceptionOptions {
  code: ErrorCode;
  message: string;
  status: HttpStatus;
  details?: Record<string, unknown>;
  recoverable?: boolean;
  recoveryHint?: string;
  recoveryUrl?: string;
}

export class AppException extends HttpException {
  readonly code: ErrorCode;
  readonly recoverable: boolean;
  readonly errorDetails?: Record<string, unknown>;
  readonly recoveryHint?: string;
  readonly recoveryUrl?: string;

  constructor(opts: AppExceptionOptions) {
    super(
      { message: opts.message, code: opts.code, details: opts.details, recoverable: opts.recoverable ?? true, recoveryHint: opts.recoveryHint, recoveryUrl: opts.recoveryUrl },
      opts.status,
    );
    this.code = opts.code;
    this.recoverable = opts.recoverable ?? true;
    this.errorDetails = opts.details;
    this.recoveryHint = opts.recoveryHint;
    this.recoveryUrl = opts.recoveryUrl;
  }
}
