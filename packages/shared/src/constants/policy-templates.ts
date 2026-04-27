import type { PolicyTemplate } from '../types/policy';

export const POLICY_TEMPLATES: PolicyTemplate[] = [
  {
    id: 'require-tests',
    name: 'Require test files',
    description: 'PRs must include at least one test file',
    type: 'pr',
    conditions: {
      logic: 'and',
      conditions: [{ provider: 'github', check: 'pr.files', operator: 'any_match', value: '*.test.*' }],
    },
    message: 'This PR needs test files. Your team requires tests for all changes.',
    requiredIntegrations: ['github'],
  },
  {
    id: 'max-pr-size',
    name: 'Limit PR size',
    description: 'PRs must be under 500 lines changed',
    type: 'pr',
    conditions: {
      logic: 'and',
      conditions: [{ provider: 'github', check: 'pr.lines_changed', operator: 'lte', value: 500 }],
    },
    message: 'This PR has {{actual_value}} lines changed. Your team limits PRs to 500 lines. Consider splitting into smaller PRs.',
    requiredIntegrations: ['github'],
  },
  {
    id: 'require-review',
    name: 'Require approval',
    description: 'PRs must have at least one approving review',
    type: 'pr',
    conditions: {
      logic: 'and',
      conditions: [{ provider: 'github', check: 'pr.review_status', operator: 'eq', value: 'approved' }],
    },
    message: 'This PR needs an approving review before merge.',
    requiredIntegrations: ['github'],
  },
  {
    id: 'require-labels',
    name: 'Require labels',
    description: 'PRs must have at least one label',
    type: 'pr',
    conditions: {
      logic: 'and',
      conditions: [{ provider: 'github', check: 'pr.labels', operator: 'is_not_empty' }],
    },
    message: 'This PR needs at least one label for categorization.',
    requiredIntegrations: ['github'],
  },
  {
    id: 'no-oversized-unlabeled',
    name: 'Large PRs need architecture label',
    description: 'PRs over 300 lines must have an "architecture" label',
    type: 'pr',
    conditions: {
      logic: 'or',
      conditions: [
        { provider: 'github', check: 'pr.lines_changed', operator: 'lte', value: 300 },
        { provider: 'github', check: 'pr.labels', operator: 'contains', value: 'architecture' },
      ],
    },
    message: 'Large PRs (300+ lines) require an "architecture" label. Add the label or split the PR.',
    requiredIntegrations: ['github'],
  },
  {
    id: 'cost-budget-check',
    name: 'Vercel budget guard',
    description: 'Block merges when Vercel spend exceeds budget',
    type: 'pr',
    conditions: {
      logic: 'and',
      conditions: [{ provider: 'vercel', check: 'billing.mtd', operator: 'lte', value: 500 }],
    },
    message: 'Vercel spend is {{actual_value}}. Your team has set a $500 monthly budget limit. Contact your billing admin.',
    requiredIntegrations: ['github', 'vercel'],
  },
];
