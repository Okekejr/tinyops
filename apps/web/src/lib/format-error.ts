import { ApiError } from './api-client';
import { capitalize } from './utils';
import type { ErrorCode } from '@tinyops/shared';

const CODE_MESSAGES: Partial<Record<ErrorCode, (error: ApiError) => string>> = {
  VALIDATION_FAILED: (e) => e.message,
  SESSION_EXPIRED: () => 'Session expired. Sign in again.',
  FORBIDDEN: (e) => e.message || 'Insufficient permissions for this action.',
  PLAN_LIMIT_EXCEEDED: (e) => {
    const d = e.details;
    if (d?.resource && d?.limit) {
      return `${capitalize(String(d.resource))} limit reached (${d.used}/${d.limit}).`;
    }
    return 'Plan limit reached. Upgrade for more.';
  },
  PAYMENT_REQUIRED: () => 'Payment required. Check your billing settings.',
  NOT_FOUND: () => 'Resource not found.',
  CONFLICT: (e) => e.message,
  GONE: (e) => e.message || 'This resource is no longer available.',
  RATE_LIMITED: (e) => {
    const retryMs = e.details?.retryAfterMs;
    if (typeof retryMs === 'number') {
      return `Rate limit reached. Try again in ${Math.ceil(retryMs / 1000)}s.`;
    }
    return 'Rate limit reached. Try again in a moment.';
  },
  INTERNAL_ERROR: (e) => {
    const ref = e.requestId;
    return ref ? `Server error. Try again. (ref: ${ref})` : 'Server error. Try again.';
  },
  SERVICE_UNAVAILABLE: () => 'Service temporarily unavailable. Try again.',
};

export function formatErrorForUser(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code) {
      const handler = CODE_MESSAGES[error.code];
      if (handler) return handler(error);
    }

    if (error.status >= 500) {
      const ref = error.requestId ?? (typeof error.details?.requestId === 'string' ? error.details.requestId : undefined);
      return ref ? `Server error. Try again. (ref: ${ref})` : 'Server error. Try again.';
    }
    if (error.status === 401) return 'Session expired. Sign in again.';
    if (error.status === 402) return 'Upgrade required for this action.';
    if (error.status === 403) return 'Insufficient permissions for this action.';
    if (error.status === 404) return 'Resource not found.';
    if (error.status === 409) return error.message;
    if (error.status === 422) return error.message;
    if (error.status === 429) return 'Rate limit reached. Try again in a moment.';
    return error.message;
  }
  if (error instanceof TypeError && error.message.includes('fetch')) {
    return 'Connection failed. Check your network.';
  }
  if (error instanceof Error) {
    if (error.message.includes('network') || error.message.includes('Failed to fetch')) {
      return 'Connection failed. Check your network.';
    }
  }
  return 'Unexpected error. Try again.';
}
