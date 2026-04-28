import type { RuleFormState } from './rule-yaml';

export interface RuleTemplate {
  id: string;
  name: string;
  description: string;
  category: 'cost-alerts' | 'pr-hygiene' | 'deployment-safety' | 'notifications';
  icon: string;
  state: RuleFormState;
}

const defaultGuard = { duringBusinessHours: false, excludeFreezeWindows: false, daysOfWeek: [] as number[] };

export const ruleTemplates: RuleTemplate[] = [
  {
    id: 'stale-pr-alert',
    name: 'Stale PR alert',
    description: 'Notify Slack when any PR has been open for more than 3 days',
    category: 'pr-hygiene',
    icon: 'GitPullRequest',
    state: {
      name: 'stale-pr-alert',
      triggerType: 'schedule',
      triggerConfig: { cron: '0 9 * * 1-5' },
      condition: { provider: 'github', check: 'pr.age', operator: 'gt', value: 3 },
      skipCondition: false,
      action: { provider: 'slack', method: 'send_message', params: { channel: '#your-channel', message: 'Stale PR alert: {{condition.result}} days old' } },
      scheduleGuard: defaultGuard,
    },
  },
  {
    id: 'vercel-cost-spike',
    name: 'Vercel cost spike',
    description: 'Alert when month-to-date Vercel costs exceed a threshold',
    category: 'cost-alerts',
    icon: 'DollarSign',
    state: {
      name: 'vercel-cost-spike',
      triggerType: 'schedule',
      triggerConfig: { cron: '0 */6 * * *' },
      condition: { provider: 'vercel', check: 'billing.mtd', operator: 'gt', value: 50 },
      skipCondition: false,
      action: { provider: 'slack', method: 'send_message', params: { channel: '#your-channel', message: 'Vercel cost alert: ${{condition.result}} MTD' } },
      scheduleGuard: defaultGuard,
    },
  },
  {
    id: 'large-pr-warning',
    name: 'Large PR warning',
    description: 'Comment on PRs with more than 500 lines changed',
    category: 'pr-hygiene',
    icon: 'FileWarning',
    state: {
      name: 'large-pr-warning',
      triggerType: 'webhook',
      triggerConfig: { source: 'github', event: 'github.pull_request.opened' },
      condition: { provider: 'github', check: 'pr.lines_changed', operator: 'gt', value: 500 },
      skipCondition: false,
      action: { provider: 'github', method: 'pr_comment', params: { body: 'This PR has {{condition.result}} lines changed. Consider splitting it into smaller PRs.' } },
      scheduleGuard: defaultGuard,
    },
  },
  {
    id: 'weekly-repo-summary',
    name: 'Weekly repo summary',
    description: 'Email a weekly summary of open issues and PRs every Monday',
    category: 'notifications',
    icon: 'CalendarDays',
    state: {
      name: 'weekly-repo-summary',
      triggerType: 'schedule',
      triggerConfig: { cron: '0 9 * * 1' },
      condition: { provider: 'github', check: 'repo.open_prs', operator: 'gt', value: 0 },
      skipCondition: false,
      action: { provider: 'email', method: 'send', params: { to: '{{org.owner.email}}', subject: 'Weekly repo summary — {{rule.name}}', body: 'Open PRs: {{condition.result}}' } },
      scheduleGuard: defaultGuard,
    },
  },
  {
    id: 'deploy-rollback',
    name: 'Deploy rollback on error',
    description: 'Automatically rollback Vercel deployment when a workflow fails',
    category: 'deployment-safety',
    icon: 'RotateCcw',
    state: {
      name: 'deploy-rollback',
      triggerType: 'webhook',
      triggerConfig: { source: 'github', event: 'github.workflow_run.completed' },
      condition: { provider: '', check: '', operator: '', value: '' },
      skipCondition: true,
      action: { provider: 'vercel', method: 'rollback', params: { project: 'your-project' } },
      scheduleGuard: defaultGuard,
    },
  },
  {
    id: 'release-notification',
    name: 'Release notification',
    description: 'Notify Slack when a new release is published on GitHub',
    category: 'notifications',
    icon: 'Megaphone',
    state: {
      name: 'release-notification',
      triggerType: 'webhook',
      triggerConfig: { source: 'generic', event: 'release' },
      condition: { provider: '', check: '', operator: '', value: '' },
      skipCondition: true,
      action: { provider: 'slack', method: 'send_message', params: { channel: '#your-channel', message: 'New push to repo: {{trigger.data}}' } },
      scheduleGuard: defaultGuard,
    },
  },
];

export const templateCategories = [
  { id: 'pr-hygiene', label: 'PR Hygiene' },
  { id: 'cost-alerts', label: 'Cost Alerts' },
  { id: 'deployment-safety', label: 'Deployment Safety' },
  { id: 'notifications', label: 'Notifications' },
] as const;
