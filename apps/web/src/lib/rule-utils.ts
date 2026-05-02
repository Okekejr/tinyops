export function getRuleRepo(rule: { conditionConfig?: unknown; actionConfig?: unknown }): string | null {
  const cc = rule.conditionConfig as Record<string, unknown> | null;
  const ac = rule.actionConfig as Record<string, unknown> | undefined;
  const repo = cc?.repo ?? ac?.repo;
  return typeof repo === 'string' ? repo : null;
}
