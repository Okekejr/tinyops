export const TERMINOLOGY = {
  ruleModes: {
    disabled: { label: 'Off' },
    shadow: { label: 'Watch' },
    live: { label: 'Live' },
  },
  enforcement: {
    advisory: { label: 'Observe' },
    warn: { label: 'Warn' },
    block: { label: 'Require' },
  },
  evaluation: 'Check',
  evaluationPlural: 'Checks',
  evaluationHistory: 'Check history',
  evaluationStat: 'Checks run',
  scheduleGuard: 'Timing rules',
} as const;
