export const CHECK_LABELS: Record<string, {
  label: string;
  description: string;
  example: string;
}> = {
  'pr.files': {
    label: 'Files changed in PR',
    description: 'The list of files modified in the pull request',
    example: 'e.g. checks if PR modifies sensitive files like .env or Dockerfile',
  },
  'pr.labels': {
    label: 'PR labels',
    description: 'Labels applied to the pull request',
    example: 'e.g. requires a "reviewed" or "ready" label before merge',
  },
  'pr.review_status': {
    label: 'Review status',
    description: 'Whether the PR has been reviewed and approved',
    example: 'e.g. requires at least one approving review',
  },
  'pr.lines_changed': {
    label: 'Lines of code changed',
    description: 'Total number of lines added and removed',
    example: 'e.g. flags PRs that change more than 500 lines',
  },
  'pr.age': {
    label: 'PR age (days)',
    description: 'How long the PR has been open in days',
    example: 'e.g. warns when a PR has been open for more than 3 days',
  },
  'pr.age_hours': {
    label: 'PR age (hours)',
    description: 'How long the PR has been open in hours',
    example: 'e.g. alerts when a PR has been open for more than 24 hours',
  },
  'repo.open_prs': {
    label: 'Open PR count',
    description: 'Number of open pull requests in the repository',
    example: 'e.g. alerts when a repo has more than 10 open PRs',
  },
  'billing.mtd': {
    label: 'Month-to-date spend',
    description: 'Current billing amount for the month so far',
    example: 'e.g. warns when Vercel spend exceeds $500 this month',
  },
  'billing.projected': {
    label: 'Projected monthly spend',
    description: 'Estimated total spend by end of month based on current usage',
    example: 'e.g. alerts when projected spend will exceed budget',
  },
};

export const OPERATOR_LABELS: Record<string, { symbol: string; label: string }> = {
  'gt': { symbol: '>', label: 'greater than' },
  'lt': { symbol: '<', label: 'less than' },
  'eq': { symbol: '=', label: 'equals' },
  'gte': { symbol: '>=', label: 'at least' },
  'lte': { symbol: '<=', label: 'at most' },
  'contains': { symbol: 'contains', label: 'contains' },
  'not_contains': { symbol: 'not contains', label: 'does not contain' },
  'matches': { symbol: 'matches', label: 'matches pattern' },
  'any_match': { symbol: 'any match', label: 'any match' },
  'none_match': { symbol: 'none match', label: 'no match' },
  'is_empty': { symbol: 'is empty', label: 'is empty' },
  'is_not_empty': { symbol: 'is not empty', label: 'is not empty' },
};

export const ENFORCEMENT_LABELS: Record<string, string> = {
  'advisory': 'Observe',
  'warn': 'Warn',
  'block': 'Require',
};
