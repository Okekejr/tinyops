import type { WarningReason } from '../constants/skip-reasons';

export interface ValidationWarning {
  ruleId: string;
  ruleName?: string;
  field: string;
  reason: WarningReason;
  detail: string;
  lastSuccessful?: string | null;
}
