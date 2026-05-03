export const APPROVAL_ACTIONS = [
  'enable_production_rule',
  'delete_rule_with_history',
  'edit_active_policy',
] as const;

export type ApprovalAction = (typeof APPROVAL_ACTIONS)[number];
