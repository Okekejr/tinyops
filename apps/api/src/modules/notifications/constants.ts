export const DIGEST_CATEGORIES: string[] = [
  'pr_health',
  'rule_alerts',
  'policy_violations',
  'integration_issues',
  'team_updates',
];

export const VALID_FREQUENCIES = ['immediate', 'daily_digest'] as const;
export type ValidFrequency = (typeof VALID_FREQUENCIES)[number];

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
};

export const MANDATORY_CATEGORIES = ['billing', 'ownership_transfer'];

export const QUIET_HOURS_EXEMPT_CATEGORIES = ['billing', 'security', 'rule_alerts', 'system_alerts', 'ownership_transfer', 'policy_violations'];

export const DEFAULT_PREFERENCES: Record<
  string,
  { emailEnabled: boolean; emailFrequency: string }
> = {
  security: { emailEnabled: true, emailFrequency: 'immediate' },
  system_alerts: { emailEnabled: true, emailFrequency: 'immediate' },
  billing: { emailEnabled: true, emailFrequency: 'immediate' },
  approvals: { emailEnabled: true, emailFrequency: 'immediate' },
  pr_health: { emailEnabled: true, emailFrequency: 'daily_digest' },
  rule_alerts: { emailEnabled: true, emailFrequency: 'daily_digest' },
  cost_guard: { emailEnabled: true, emailFrequency: 'immediate' },
  deploy_safety: { emailEnabled: true, emailFrequency: 'immediate' },
  integration_issues: { emailEnabled: true, emailFrequency: 'immediate' },
  policy_violations: { emailEnabled: true, emailFrequency: 'daily_digest' },
  data_availability: { emailEnabled: true, emailFrequency: 'immediate' },
  team_updates: { emailEnabled: true, emailFrequency: 'daily_digest' },
  ownership_transfer: { emailEnabled: true, emailFrequency: 'immediate' },
  product_updates: { emailEnabled: true, emailFrequency: 'immediate' },
};
