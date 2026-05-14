import type { ErrorCode } from './error-codes';

export type ErrorAction =
  | 'retry'
  | 'redirect_login'
  | 'show_upgrade'
  | 'show_inline'
  | 'show_field_errors'
  | 'show_message'
  | 'auto_retry'
  | 'force_logout';

export const ERROR_ACTION_MAP: Record<ErrorCode, ErrorAction> = {
  VALIDATION_FAILED: 'show_field_errors',
  SESSION_EXPIRED: 'redirect_login',
  FORBIDDEN: 'show_message',
  PLAN_LIMIT_EXCEEDED: 'show_upgrade',
  PAYMENT_REQUIRED: 'show_upgrade',
  NOT_FOUND: 'show_message',
  CONFLICT: 'show_message',
  GONE: 'show_message',
  RATE_LIMITED: 'auto_retry',
  INTERNAL_ERROR: 'retry',
  SERVICE_UNAVAILABLE: 'auto_retry',
  WEBHOOK_SIGNATURE_MISSING: 'show_message',
  WEBHOOK_SIGNATURE_INVALID: 'show_message',
  ORG_MEMBERSHIP_REVOKED: 'force_logout',
  ACCOUNT_PENDING_DELETION: 'show_message',
  ORG_PENDING_DELETION: 'show_message',
  CONFIG_VALIDATION_FAILED: 'show_inline',
  API_KEY_INVALID: 'show_message',
  SCOPE_INSUFFICIENT: 'show_message',
  API_KEY_EXPIRED: 'show_message',
  API_KEY_REVOKED: 'show_message',
};
