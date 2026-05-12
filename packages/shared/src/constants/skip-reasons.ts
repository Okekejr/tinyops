export const SKIP_REASONS = {
  INVALID_CONDITION_CONFIG: 'invalid_condition_config',
  INVALID_ACTION_CONFIG: 'invalid_action_config',
} as const;

export type SkipReason = (typeof SKIP_REASONS)[keyof typeof SKIP_REASONS];

export const WARNING_REASONS = {
  INVALID_CONFIG: 'invalid_config',
} as const;

export type WarningReason = (typeof WARNING_REASONS)[keyof typeof WARNING_REASONS];
