import type { ErrorCode } from '../constants/error-codes';

export interface ApiErrorResponse {
  statusCode: number;
  message: string;
  code: ErrorCode;
  recoverable: boolean;
  details?: Record<string, unknown>;
  requestId: string;
  timestamp: string;
  path: string;
  recoveryHint?: string;
  recoveryUrl?: string;
}
