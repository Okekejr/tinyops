export const LIFECYCLE_DAYS = [0, 1, 3, 7, 14] as const;
export type LifecycleDay = (typeof LIFECYCLE_DAYS)[number];

export const LIFECYCLE_DELAYS_MS: Record<Exclude<LifecycleDay, 0>, number> = {
  1: 24 * 60 * 60 * 1000,
  3: 3 * 24 * 60 * 60 * 1000,
  7: 7 * 24 * 60 * 60 * 1000,
  14: 14 * 24 * 60 * 60 * 1000,
};

export const LIFECYCLE_ORDINALS: Record<LifecycleDay, number> = {
  0: 1, 1: 2, 3: 3, 7: 4, 14: 5,
};

export const LIFECYCLE_SUBJECTS = {
  0: 'Your workspace is ready',
  1: 'Activate PR Health in one click',
  3: {
    active: (count: number) => `${count} issues found in your repos`,
    noIssues: 'Your workflow is clean',
    inactive: 'What governance catches for teams like yours',
  },
  7: {
    standard: 'Ship 40% faster with Pro',
    tips: 'Getting more from your workspace',
  },
  14: '20% off Pro for your first 3 months',
} as const;

export const SKIP_THRESHOLDS = {
  DAY_7_MIN_RULES: 3,
  DAY_7_MIN_EXECUTIONS: 5,
} as const;

export const SEQUENCE_SUBTITLES: Record<LifecycleDay, string> = {
  0: 'Getting started',
  1: 'Getting started',
  3: 'Getting started',
  7: 'Your workspace journey',
  14: 'Your 2-week check-in',
};
