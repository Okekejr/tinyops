export interface PopularRule {
  ruleTemplate: string;
  adoptionRate: number;
  reason: string;
  suggestedName: string;
  triggerType: 'webhook' | 'schedule' | 'poll';
  triggerConfig: Record<string, unknown>;
  conditionConfig: Record<string, unknown>;
  actionConfig: Record<string, unknown>;
  requiredIntegrations: string[];
}

export const BOOTSTRAP_COLLABORATIVE_DATA: Record<string, PopularRule[]> = {
  'github+vercel+team_5_plus': [
    {
      ruleTemplate: 'stale-pr-alert',
      adoptionRate: 73,
      reason: '73% of teams with GitHub + Vercel and 5+ members enable stale PR alerts',
      suggestedName: 'Alert on stale PRs (>7 days)',
      triggerType: 'schedule',
      triggerConfig: { interval: '1d' },
      conditionConfig: { check: 'pr.age', operator: 'gt', value: 7 },
      actionConfig: { type: 'notify', channel: 'in_app' },
      requiredIntegrations: ['github'],
    },
    {
      ruleTemplate: 'deploy-cost-cap',
      adoptionRate: 61,
      reason: '61% of similar teams set cost caps on deployments',
      suggestedName: 'Alert on Vercel cost spike (>2x)',
      triggerType: 'schedule',
      triggerConfig: { interval: '1d' },
      conditionConfig: { check: 'billing.mtd_ratio', operator: 'gt', value: 2 },
      actionConfig: { type: 'notify', channel: 'in_app' },
      requiredIntegrations: ['vercel'],
    },
  ],
  'github+supabase+team_3_plus': [
    {
      ruleTemplate: 'review-requirement',
      adoptionRate: 82,
      reason: '82% of teams with your setup require PR reviews before merge',
      suggestedName: 'Require PR review before merge',
      triggerType: 'webhook',
      triggerConfig: { event: 'pull_request.closed' },
      conditionConfig: { check: 'pr.review_status', operator: 'eq', value: 'pending' },
      actionConfig: { type: 'notify', channel: 'in_app' },
      requiredIntegrations: ['github'],
    },
  ],
  'github+team_3_plus': [
    {
      ruleTemplate: 'large-pr-alert',
      adoptionRate: 67,
      reason: '67% of teams with 3+ members flag large PRs (>500 lines)',
      suggestedName: 'Flag large PRs (>500 lines)',
      triggerType: 'webhook',
      triggerConfig: { event: 'pull_request.opened' },
      conditionConfig: { check: 'pr.lines_changed', operator: 'gt', value: 500 },
      actionConfig: { type: 'notify', channel: 'in_app' },
      requiredIntegrations: ['github'],
    },
  ],
  'vercel+team_any': [
    {
      ruleTemplate: 'deploy-failure-alert',
      adoptionRate: 78,
      reason: '78% of teams using Vercel set up deploy failure alerts',
      suggestedName: 'Alert on deploy failures',
      triggerType: 'webhook',
      triggerConfig: { event: 'deployment.error' },
      conditionConfig: { check: 'deployment.status', operator: 'eq', value: 'error' },
      actionConfig: { type: 'notify', channel: 'in_app' },
      requiredIntegrations: ['vercel'],
    },
  ],
};
