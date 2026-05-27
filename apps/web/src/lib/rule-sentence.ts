import cronstrue from 'cronstrue';
import { CronExpressionParser } from 'cron-parser';
import type { RuleFormState } from './rule-yaml';

export interface SentenceSegment {
  text: string;
  type: 'trigger' | 'condition' | 'action' | 'placeholder';
}

const operatorLabels: Record<string, string> = {
  gt: 'is greater than',
  lt: 'is less than',
  gte: 'is at least',
  lte: 'is at most',
  eq: 'equals',
  contains: 'contains',
  not_contains: 'does not contain',
  none_match: 'has no files matching',
  any_match: 'has files matching',
  is_empty: 'is empty',
  is_not_empty: 'is not empty',
  matches: 'matches',
};

const checkLabels: Record<string, string> = {
  'pr.age': 'PR age',
  'pr.age_hours': 'PR age (hours)',
  'pr.lines_changed': 'lines changed',
  'repo.open_issues': 'open issues',
  'repo.open_prs': 'open PRs',
  'billing.mtd': 'month-to-date cost',
  'channel.member_count': 'channel member count',
};

const intervalLabels: Record<string, string> = {
  '5m': '5 minutes',
  '15m': '15 minutes',
  '30m': '30 minutes',
  '1h': '1 hour',
  '6h': '6 hours',
  '12h': '12 hours',
  '24h': '24 hours',
};

const actionLabels: Record<string, Record<string, string>> = {
  github: { pr_comment: 'comment on the PR', create_issue: 'create a GitHub issue', add_label: 'add a label' },
  slack: { send_message: 'send a Slack message', send_dm: 'send a Slack DM', upload_file: 'upload a file to Slack' },
  vercel: { redeploy: 'redeploy on Vercel', rollback: 'rollback on Vercel' },
  email: { send: 'send an email' },
};

export function generateSentence(state: RuleFormState): SentenceSegment[] {
  const segments: SentenceSegment[] = [];

  const triggerText = describeTrigger(state);
  if (triggerText) {
    segments.push({ text: triggerText, type: 'trigger' });
  } else {
    segments.push({ text: 'When triggered', type: 'placeholder' });
  }

  segments.push({ text: ', ', type: 'trigger' });

  if (state.skipCondition) {
    segments.push({ text: 'always ', type: 'condition' });
  } else if (state.condition.provider && state.condition.check && state.condition.operator) {
    const condText = describeCondition(state);
    segments.push({ text: `if ${condText}, `, type: 'condition' });
  } else {
    segments.push({ text: 'add a condition, ', type: 'placeholder' });
  }

  if (state.action.provider && state.action.method) {
    const actionText = describeAction(state);
    segments.push({ text: actionText, type: 'action' });
  } else {
    segments.push({ text: 'choose an action', type: 'placeholder' });
  }

  segments.push({ text: '.', type: 'action' });

  return segments;
}

function describeTrigger(state: RuleFormState): string | null {
  const { triggerType, triggerConfig } = state;
  if (triggerType === 'schedule' && triggerConfig.cron) {
    return describeCron(triggerConfig.cron);
  }
  if (triggerType === 'poll' && triggerConfig.interval) {
    const label = intervalLabels[triggerConfig.interval] ?? triggerConfig.interval;
    return `Every ${label}`;
  }
  if (triggerType === 'webhook' && triggerConfig.event) {
    const event = triggerConfig.event.replace(/\./g, ' ').replace('github ', '');
    return `When ${event} fires`;
  }
  return null;
}

function describeCondition(state: RuleFormState): string {
  const { condition } = state;
  const check = checkLabels[condition.check] ?? condition.check;
  const op = operatorLabels[condition.operator] ?? condition.operator;
  const repo = condition.repo ? ` on ${condition.repo}` : '';

  if (condition.operator === 'is_empty' || condition.operator === 'is_not_empty') {
    return `${check} ${op}${repo}`;
  }
  return `${check} ${op} ${condition.value}${repo}`;
}

function describeAction(state: RuleFormState): string {
  const { action } = state;
  const label = actionLabels[action.provider]?.[action.method];
  if (label) return label;
  return `run ${action.provider}.${action.method}`;
}

export function describeCron(cron: string): string {
  try {
    return cronstrue.toString(cron, { use24HourTimeFormat: false });
  } catch {
    return cron;
  }
}

export function nextRunTime(cron: string): Date | null {
  try {
    const expr = CronExpressionParser.parse(cron);
    return expr.next().toDate();
  } catch {
    return null;
  }
}
