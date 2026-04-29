import { ApiError } from './api-client';

export function formatErrorForUser(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status >= 500) {
      const ref = error.details?.requestId;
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
