export const FAILED_OP_CATEGORIES = {
  COMMIT_STATUS: 'commit_status',
  PR_COMMENT: 'pr_comment',
  EMAIL_NOTIFICATION: 'email_notification',
  EXECUTION_NOTIFICATION: 'execution_notification',
  RECOVERY: 'recovery',
  SECURITY_ALERT: 'security_alert',
  RATE_LIMITING_FALLBACK: 'rate_limiting_fallback',
} as const;

export const FAILED_OP_OPERATIONS = {
  SET_COMMIT_STATUS: 'set_commit_status',
  SET_PENDING_STATUS: 'set_pending_status',
  PR_COMMENT: 'pr_comment',
  SEND_ALERT_EMAIL: 'send_alert_email',
  LIMIT_REACHED: 'limit_reached',
  AUTO_RECOVERY: 'auto_recovery',
  SEND_SECURITY_ALERT: 'send_security_alert',
  SEND_DIGEST_EMAIL: 'send_digest_email',
  RATE_LIMIT_FALLBACK_ACTIVE: 'rate_limit_fallback_active',
} as const;

export type FailedOpCategory = typeof FAILED_OP_CATEGORIES[keyof typeof FAILED_OP_CATEGORIES];
export type FailedOpOperation = typeof FAILED_OP_OPERATIONS[keyof typeof FAILED_OP_OPERATIONS];
