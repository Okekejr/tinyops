export const PR_HEALTH_PACK_ID = 'pr-health';

export const SCORE_WEIGHTS: Record<string, number> = {
  stale_pr: 3,
  oversized_pr: 2,
  missing_tests: 2,
};

export const PR_HEALTH_RULES = {
  stalePr: {
    name: 'Stale PR Detection',
    description: 'Alert when a PR has no activity for more than 7 days',
    status: 'live' as const,
    defaultThreshold: 7,
    unit: 'days',
    yaml: (repo: string) =>
      `name: Stale PR Detection
trigger:
  type: poll
  interval: "1h"
condition:
  provider: github
  check: pr.age  # returns age in days
  operator: gt
  value: 7  # days
  repo: "${repo}"
action:
  provider: github
  method: pr_comment
  params:
    body: "⚠️ This PR has been open for {{condition.result}} days with no activity. Consider reviewing or closing it."
  repo: "${repo}"`,
  },
  oversizedPr: {
    name: 'Oversized PR Warning',
    description: 'Alert when a PR exceeds 500 lines changed',
    status: 'live' as const,
    defaultThreshold: 500,
    unit: 'lines',
    yaml: (repo: string) =>
      `name: Oversized PR Warning
trigger:
  type: webhook
  event: pull_request.opened
condition:
  provider: github
  check: pr.lines_changed  # returns total lines (additions + deletions)
  operator: gt
  value: 500  # lines changed
  repo: "${repo}"
action:
  provider: github
  method: pr_comment
  params:
    body: "⚠️ This PR has {{condition.result}} lines changed. Consider splitting into smaller PRs for easier review."
  repo: "${repo}"`,
  },
  missingTests: {
    name: 'Missing Tests Alert',
    description: 'Alert when a PR has no test file changes',
    status: 'live' as const,
    defaultThreshold: null as number | null,
    unit: null as string | null,
    yaml: (repo: string) =>
      `name: Missing Tests Alert
trigger:
  type: webhook
  event: pull_request.opened
condition:
  provider: github
  check: pr.files
  operator: none_match
  value: "*.test.*"
  repo: "${repo}"
action:
  provider: github
  method: pr_comment
  params:
    body: "⚠️ This PR doesn't include any test files. Consider adding tests for your changes."
  repo: "${repo}"`,
  },
  reviewSla: {
    name: 'Review SLA Monitor',
    description: 'Alert when a PR awaits review for more than 24 hours',
    status: 'coming_soon' as const,
    defaultThreshold: 24,
    unit: 'hours',
    yaml: (_repo: string) => '',
  },
  riskyMerge: {
    name: 'Risky Merge Guard',
    description: 'Warn on merges after Friday 4pm',
    status: 'coming_soon' as const,
    defaultThreshold: null as number | null,
    unit: null as string | null,
    yaml: (_repo: string) => '',
  },
} as const;

export type PrHealthRuleKey = keyof typeof PR_HEALTH_RULES;
