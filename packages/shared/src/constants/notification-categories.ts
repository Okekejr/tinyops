export const NOTIFICATION_CATEGORIES = {
  SECURITY: 'security',
  BILLING: 'billing',
  APPROVALS: 'approvals',
  PR_HEALTH: 'pr_health',
  RULE_ALERTS: 'rule_alerts',
  COST_GUARD: 'cost_guard',
  DEPLOY_SAFETY: 'deploy_safety',
  INTEGRATION_ISSUES: 'integration_issues',
  POLICY_VIOLATIONS: 'policy_violations',
  DATA_AVAILABILITY: 'data_availability',
  TEAM_UPDATES: 'team_updates',
  SYSTEM_ALERTS: 'system_alerts',
  OWNERSHIP_TRANSFER: 'ownership_transfer',
  PRODUCT_UPDATES: 'product_updates',
  ONBOARDING: 'onboarding',
} as const;

export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[keyof typeof NOTIFICATION_CATEGORIES];

export const CATEGORY_LABELS: Record<string, string> = {
  security: 'Security alerts',
  billing: 'Payment issues',
  approvals: 'Approval requests',
  pr_health: 'PR Health',
  rule_alerts: 'Rule Alerts',
  cost_guard: 'Cost Guard',
  deploy_safety: 'Deploy Safety',
  integration_issues: 'Integration Issues',
  policy_violations: 'Policy Violations',
  data_availability: 'Data Availability',
  team_updates: 'Team Updates',
  system_alerts: 'System Alerts',
  ownership_transfer: 'Ownership Transfer',
  product_updates: 'Product Updates',
  onboarding: 'Getting started sequence',
};
