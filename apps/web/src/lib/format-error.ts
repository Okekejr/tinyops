import { ApiError } from './api-client';
import { capitalize } from './utils';
import type { ErrorCode } from '@tinyops/shared';

const CODE_MESSAGES: Partial<Record<ErrorCode, (error: ApiError) => FormattedError>> = {
  VALIDATION_FAILED: (e) => {
    const fields = e.details?.fields;
    if (fields && typeof fields === 'object') {
      const entries = Object.entries(fields).filter(([, v]) => typeof v === 'string');
      if (entries.length > 0) {
        const humanize = (key: string) => key.replace(/([A-Z])/g, ' $1').toLowerCase().trim();
        const format = ([key, msg]: [string, unknown]) =>
          key === '_root' ? String(msg) : `${humanize(key)}: ${msg}`;

        const primary = format(entries[0]);
        if (entries.length === 1) return { message: primary };
        const overflow = entries.length - 1;
        return {
          message: primary,
          description: overflow === 1
            ? format(entries[1])
            : `${format(entries[1])} (+${overflow - 1} more)`,
        };
      }
    }
    return { message: e.message };
  },
  SESSION_EXPIRED: () => ({ message: 'Session expired', description: 'Sign in again to continue.', persistent: true }),
  FORBIDDEN: (e) => {
    const requiredRole = e.message?.match(/requires the (.+) role/)?.[1];
    return {
      message: requiredRole ? `${requiredRole} role required` : (e.message || 'Insufficient permissions'),
      description: requiredRole
        ? `This action requires the ${requiredRole} role. Contact your team owner to request access.`
        : 'Contact your team admin for access.',
    };
  },
  PLAN_LIMIT_EXCEEDED: (e) => {
    const d = e.details;
    if (d?.resource && d?.limit) {
      return { message: `${capitalize(String(d.resource))} limit reached`, description: `${d.used}/${d.limit} used. Upgrade for more.`, persistent: true };
    }
    return { message: 'Plan limit reached', description: 'Upgrade to continue.', persistent: true };
  },
  PAYMENT_REQUIRED: () => ({ message: 'Payment required', description: 'Check your billing settings.', persistent: true }),
  NOT_FOUND: (e) => ({ message: e.message || 'Resource not found.' }),
  CONFLICT: (e) => ({ message: e.message }),
  GONE: (e) => ({ message: e.message || 'This resource is no longer available.' }),
  RATE_LIMITED: (e) => {
    const retryMs = e.details?.retryAfterMs;
    const resource = e.details?.resource as string | undefined;
    const hint = e.recoveryHint;

    if (hint) {
      return { message: hint };
    }
    const RESOURCE_LABELS: Record<string, string> = {
      'policy-retry': 'policy check',
      'test-digest': 'test email',
      'webhook-ingestion': 'webhook delivery',
      'slug-check': 'checking availability',
      'resend-webhook': 'email webhook',
      'account-deletion': 'account deletion',
      'unsubscribe': 'unsubscribe',
    };
    const label = resource ? (RESOURCE_LABELS[resource] ?? resource) : null;
    if (typeof retryMs === 'number' && label) {
      return { message: `Rate limit reached for ${label}. Try again in ${Math.ceil(retryMs / 1000)}s.` };
    }
    if (typeof retryMs === 'number') {
      return { message: `Rate limit reached. Try again in ${Math.ceil(retryMs / 1000)}s.` };
    }
    return { message: 'Rate limit reached. Try again in a moment.' };
  },
  INTERNAL_ERROR: (e) => {
    const ref = e.requestId;
    return { message: ref ? `Server error — if this persists, contact support (ref: ${ref})` : 'Server error. Try again.' };
  },
  SERVICE_UNAVAILABLE: () => ({ message: 'Service temporarily unavailable. Please try again in a moment.' }),
  ORG_MEMBERSHIP_REVOKED: () => ({
    message: 'Your access has been revoked',
    description: 'You are no longer a member of this organization. Contact the org owner if you think this is a mistake.',
    persistent: true,
  }),
  ACCOUNT_PENDING_DELETION: () => ({ message: 'Your account is scheduled for deletion. Cancel deletion in Settings to continue.', persistent: true }),
  ORG_PENDING_DELETION: () => ({ message: 'This organization is scheduled for deletion. Contact the owner to cancel.', persistent: true }),
};

export interface FormattedError {
  message: string;
  description?: string;
  persistent?: boolean;
  recoveryUrl?: string;
}

export function formatErrorForUser(error: unknown): string {
  if (typeof error === 'string') {
    return error.length > 200 ? error.slice(0, 200) + '…' : error;
  }
  return formatError(error).message;
}

export function formatError(error: unknown): FormattedError {
  if (error instanceof ApiError) {
    if (error.code) {
      const handler = CODE_MESSAGES[error.code];
      if (handler) return enrichWithRecovery(handler(error), error);
    }

    if (error.status >= 500) {
      const ref = error.requestId ?? (typeof error.details?.requestId === 'string' ? error.details.requestId : undefined);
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
        message: error.message || 'Insufficient permissions',
        description: error.message
          ? 'Contact your team admin for access.'
          : 'Your role may have changed. Refresh the page to update your permissions, or contact your team admin.',
      };
    }
    if (error.status === 404) return { message: 'Resource not found.' };
    if (error.status === 409) return { message: error.message };
    if (error.status === 422) return enrichWithRecovery({ message: error.message }, error);
    if (error.status === 429) return enrichWithRecovery({ message: 'Rate limit reached. Try again in a moment.' }, error);
    return enrichWithRecovery({ message: error.message }, error);
  }
  if (error instanceof TypeError && error.message.includes('fetch')) {
    return { message: "Couldn't reach the server. Retrying..." };
  }
  if (error instanceof Error) {
    if (error.message.includes('network') || error.message.includes('Failed to fetch')) {
      return { message: "Couldn't reach the server. Retrying..." };
    }
  }
  if (typeof error === 'string') {
    return { message: error.length > 200 ? error.slice(0, 200) + '…' : error };
  }
  return { message: 'Unexpected error. Try again.' };
}

function enrichWithRecovery(formatted: FormattedError, error: unknown): FormattedError {
  if (error instanceof ApiError) {
    if (error.recoveryUrl) formatted.recoveryUrl = error.recoveryUrl;
    if (error.recoveryHint && !formatted.description) formatted.description = error.recoveryHint;
  }
  return formatted;
}
