export const DIGEST_CATEGORIES: string[] = [
  'pr_health',
  'rule_alerts',
  'policy_violations',
  'integration_issues',
  'team_updates',
];

export const CATEGORY_LABELS: Record<string, string> = {
  pr_health: 'PR Health',
  rule_alerts: 'Rule Alerts',
  policy_violations: 'Policy Violations',
  integration_issues: 'Integration Issues',
  team_updates: 'Team Updates',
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
  team_updates: { emailEnabled: true, emailFrequency: 'daily_digest' },
  ownership_transfer: { emailEnabled: true, emailFrequency: 'immediate' },
  product_updates: { emailEnabled: true, emailFrequency: 'immediate' },
};
