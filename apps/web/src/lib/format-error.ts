import { ApiError } from './api-client';

export interface FormattedError {
  message: string;
  description?: string;
  persistent?: boolean;
}

export function formatErrorForUser(error: unknown): string {
  return formatError(error).message;
}

export function formatError(error: unknown): FormattedError {
  if (error instanceof ApiError) {
    if (error.status >= 500) {
      const ref = error.details?.requestId;
      return {
        message: ref
          ? `Server error — if this persists, contact support (ref: ${ref})`
          : 'Server error. Try again.',
      };
    }
    if (error.status === 401) {
      return {
        message: 'Session expired',
        description: 'Sign in again to continue.',
        persistent: true,
      };
    }
    if (error.status === 402) {
      return {
        message: 'Plan limit reached',
        description: 'Upgrade to continue.',
        persistent: true,
      };
    }
    if (error.status === 403) {
      return {
        message: 'Insufficient permissions',
        description: 'Contact your team admin for access.',
      };
    }
    if (error.status === 404) return { message: 'Resource not found.' };
    if (error.status === 409) return { message: error.message };
    if (error.status === 422) return { message: error.message };
    if (error.status === 429) return { message: 'Rate limit reached. Try again in a moment.' };
    return { message: error.message };
  }
  if (error instanceof TypeError && error.message.includes('fetch')) {
    return { message: "Couldn't reach the server. Retrying..." };
  }
  if (error instanceof Error) {
    if (error.message.includes('network') || error.message.includes('Failed to fetch')) {
      return { message: "Couldn't reach the server. Retrying..." };
    }
  }
  return { message: 'Unexpected error. Try again.' };
}
