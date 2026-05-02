import { buildApproval } from './approval.factory';
import { buildRule } from './rule.factory';

export function approvalScenario(overrides?: {
  orgId?: string;
  rule?: Record<string, unknown>;
  approval?: Record<string, unknown>;
  responderId?: string;
}) {
  const orgId = overrides?.orgId ?? 'org-1';
  const rule = buildRule({ orgId, ...overrides?.rule });
  const approval = buildApproval({
    orgId,
    ruleId: rule.id,
    ...overrides?.approval,
  });
  const responder = { id: overrides?.responderId ?? 'user-approver' };
  return { orgId, rule, approval, responder };
}

export function webhookScenario(overrides?: {
  orgId?: string;
  rule?: Record<string, unknown>;
  secret?: string;
}) {
  const orgId = overrides?.orgId ?? 'org-1';
  const secret = overrides?.secret ?? 'test-webhook-secret';
  const rule = buildRule({
    orgId,
    webhookSecret: secret,
    enabled: true,
    mode: 'live',
    ...overrides?.rule,
  });
  return { orgId, rule, secret };
}
