import { ApiError } from './api-client';
import { ERROR_ACTION_MAP, type ErrorAction } from '@tinyops/shared';

export function getErrorAction(error: unknown): ErrorAction {
  if (error instanceof ApiError && error.code) {
    return ERROR_ACTION_MAP[error.code] ?? 'retry';
  }
  if (error instanceof ApiError) {
    if (error.status === 401) return 'redirect_login';
    if (error.status === 402 || error.status === 403) return 'show_message';
    if (error.status === 429) return 'auto_retry';
  }
  return 'retry';
}

export function isRecoverable(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.recoverable ?? true;
  }
  return true;
}
