import { type RuleResponse } from '@tinyops/shared';

export function getRuleRepo(rule: Pick<RuleResponse, 'conditionConfig' | 'actionConfig'>): string | null {
  return rule.conditionConfig?.repo ?? rule.actionConfig?.repo ?? null;
}
