import type { RuleMode } from '../types/rule';

export const RULE_MODES: Record<Uppercase<RuleMode>, RuleMode> = {
  DISABLED: 'disabled',
  SHADOW: 'shadow',
  LIVE: 'live',
} as const;
