export const SECURITY_EVENT_LABELS: Record<string, string> = {
  'account.deletion_requested': 'Account deletion requested',
  'account.deletion_confirmed': 'Account deletion confirmed',
  'account.deletion_cancelled': 'Account deletion cancelled',
  'notification.preference_changed': 'Notification preferences updated',
  'notification.bulk_preferences_changed': 'All notifications disabled',
  'notification.unsubscribe_token_revoked': 'Unsubscribe links revoked',
  'auth.login': 'Sign in',
  'auth.password_changed': 'Password changed',
  'auth.session_revoked': 'Session ended',
  'security.rate_limit_exceeded': 'Suspicious activity blocked',
};

export const SECURITY_EVENT_SEVERITY: Record<string, 'blocked' | 'warning' | 'info'> = {
  'account.deletion_requested': 'warning',
  'account.deletion_confirmed': 'warning',
  'account.deletion_cancelled': 'info',
  'notification.preference_changed': 'info',
  'notification.bulk_preferences_changed': 'warning',
  'notification.unsubscribe_token_revoked': 'info',
  'auth.login': 'info',
  'auth.password_changed': 'warning',
  'auth.session_revoked': 'info',
  'security.rate_limit_exceeded': 'blocked',
};

export const SECURITY_EVENT_GUIDANCE: Record<string, string> = {
  'account.deletion_requested': 'You requested to delete your account. Cancel anytime in settings.',
  'account.deletion_confirmed': 'Deletion confirmed. Your account will be removed in 30 days.',
  'account.deletion_cancelled': 'Deletion cancelled. Your account is active.',
  'notification.preference_changed': 'A notification category was toggled. If unexpected, review your settings.',
  'notification.bulk_preferences_changed': 'All non-essential notifications were disabled. If you didn\'t do this, revoke your unsubscribe links.',
  'notification.unsubscribe_token_revoked': 'Old email unsubscribe links have been invalidated.',
  'auth.login': 'A sign-in to your account.',
  'auth.password_changed': 'Your password was changed. If unexpected, contact support immediately.',
  'auth.session_revoked': 'A session was ended.',
  'security.rate_limit_exceeded': 'Multiple failed attempts were detected and blocked on a sensitive endpoint. If you did not trigger this, your account is safe — the attempts were denied.',
};

export const SECURITY_EVENT_SOURCE_LABELS: Record<string, string> = {
  authenticated: 'Dashboard',
  unsubscribe_token: 'Email unsubscribe link',
  system: 'System',
};
