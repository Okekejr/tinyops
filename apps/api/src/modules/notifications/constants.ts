export const MANDATORY_CATEGORIES = ['billing', 'ownership_transfer', 'org_lifecycle'];

export const QUIET_HOURS_EXEMPT_CATEGORIES = ['billing', 'security', 'rule_alerts', 'system_alerts', 'ownership_transfer', 'policy_violations', 'org_lifecycle'];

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
  org_lifecycle: { emailEnabled: true, emailFrequency: 'immediate' },
};
