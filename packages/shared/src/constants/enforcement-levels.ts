import type { EnforcementLevel } from '../types/policy';

export const ENFORCEMENT_LEVELS = {
  ADVISORY: 'advisory',
  WARN: 'warn',
  BLOCK: 'block',
} as const satisfies Record<string, EnforcementLevel>;
