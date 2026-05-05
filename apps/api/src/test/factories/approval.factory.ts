export function buildApproval(overrides: Record<string, unknown> = {}) {
  return {
    id: 'approval-1',
    orgId: 'org-1',
    ruleId: 'rule-1',
    requestedBy: 'user-requester',
    actionType: 'enable_production_rule',
    status: 'pending',
    notes: null,
    ruleSnapshot: { name: 'Test Rule', mode: 'shadow', yamlSource: '' },
    expiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000),
    createdAt: new Date(),
    resolvedAt: null,
    resolvedBy: null,
    executedAt: null,
    retryCount: 0,
    lastRetryAt: null,
    lastError: null,
    ...overrides,
  };
}

export function buildApprovalResponse(overrides: Record<string, unknown> = {}) {
  return {
    id: 'response-1',
    approvalId: 'approval-1',
    responderId: 'user-approver',
    decision: 'approved',
    comment: null,
    createdAt: new Date(),
    ...overrides,
  };
}
