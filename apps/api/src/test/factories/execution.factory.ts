export function buildExecution(overrides: Record<string, unknown> = {}) {
  return {
    id: 'exec-1',
    orgId: 'org-1',
    ruleId: 'rule-1',
    repo: 'org/repo',
    status: 'running',
    mode: 'live',
    triggerData: {},
    idempotencyKey: null,
    conditionResult: null,
    conditionData: null,
    actionResult: null,
    error: null,
    durationMs: null,
    startedAt: new Date(),
    completedAt: null,
    ...overrides,
  };
}
