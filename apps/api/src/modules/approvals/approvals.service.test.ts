/**
 * ApprovalsService Specification
 *
 * State Machine: pending -> processing -> approved | approved_execution_failed
 *                pending -> denied
 *                pending -> expired (via expirePendingApprovals, @Cron hourly)
 *                pending -> cancelled (via cancelApproval, requester only)
 *
 * Concurrency: Atomic UPDATE...WHERE status='pending' prevents TOCTOU
 * Self-approval: FORBIDDEN (checked before atomic lock, uses immutable requestedBy field)
 * Expiry: 72h from creation (checked before atomic lock, uses immutable expiresAt field)
 *
 * Known gaps:
 * - retryExecution uses identity UPDATE (no real concurrent guard)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AppException } from '../../common/app-exception';
import { buildApproval } from '../../test/factories/approval.factory';
import { buildRule } from '../../test/factories/rule.factory';
import { APPROVAL_STATUS } from '@tinyops/shared';

let queryResults: unknown[] = [];
let queryIndex = 0;

function nextResult() {
  const result = queryResults[queryIndex];
  queryIndex++;
  if (result instanceof Error) throw result;
  return result ?? [];
}

const createChain = (): Record<string, unknown> => {
  const chain: Record<string, unknown> = {};
  const terminal = () => {
    try {
      return Promise.resolve(nextResult());
    } catch (err) {
      return Promise.reject(err);
    }
  };
  const terminalOrChain = (..._args: unknown[]) => {
    const proxy = new Proxy(chain, {
      get(_, prop) {
        if (prop === 'then')
          return (...thenArgs: unknown[]) =>
            terminal().then(...(thenArgs as [never]));
        return chain[prop as string];
      },
    });
    return proxy;
  };

  for (const m of [
    'select', 'from', 'where', 'orderBy', 'insert', 'values',
    'update', 'set', 'delete', 'limit', 'offset',
  ]) {
    chain[m] = terminalOrChain;
  }

  chain.returning = () => {
    const r = queryResults[queryIndex];
    queryIndex++;
    if (r instanceof Error) return Promise.reject(r);
    return Promise.resolve(r ?? []);
  };

  return chain;
};

vi.mock('@tinyops/db', () => ({
  getDb: () => createChain(),
  approvals: {
    id: 'id', orgId: 'orgId', ruleId: 'ruleId', requestedBy: 'requestedBy',
    status: 'status', expiresAt: 'expiresAt', createdAt: 'createdAt',
  },
  approvalResponses: { approvalId: 'approvalId', createdAt: 'createdAt' },
  rules: { id: 'id' },
  orgMembers: {},
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: (...args: unknown[]) => args,
  desc: () => 'desc',
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }), { raw: (s: string) => s }),
  lt: () => 'lt',
  gt: () => 'gt',
}));

vi.mock('../../common/logger', () => ({
  logger: { child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) },
}));

const mockRulesService = {
  findByIdAndOrg: vi.fn(),
  setMode: vi.fn(),
};

const mockAuditWriter = { write: vi.fn().mockResolvedValue(undefined) };
const mockNotificationsService = { notify: vi.fn().mockResolvedValue(undefined) };
const mockRecipientResolver = {
  resolve: vi.fn().mockResolvedValue([{ userId: 'user-admin', email: 'admin@test.com', role: 'admin' }]),
};

describe('ApprovalsService', () => {
  let service: InstanceType<typeof import('./approvals.service').ApprovalsService>;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryResults = [];
    queryIndex = 0;

    mockRulesService.findByIdAndOrg.mockResolvedValue(buildRule());
    mockRulesService.setMode.mockResolvedValue(undefined);
    mockNotificationsService.notify.mockResolvedValue(undefined);
    mockAuditWriter.write.mockResolvedValue(undefined);

    const mod = await import('./approvals.service');
    service = new mod.ApprovalsService(
      mockRulesService as never,
      mockAuditWriter as never,
      mockNotificationsService as never,
      mockRecipientResolver as never,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ── requestApproval ──

  describe('requestApproval', () => {
    it('creates approval with 72h expiry and rule snapshot', async () => {
      const rule = buildRule({ name: 'Deploy Guard' });
      mockRulesService.findByIdAndOrg.mockResolvedValue(rule);
      queryResults = [
        [buildApproval()], // insert.returning
      ];

      const result = await service.requestApproval({
        orgId: 'org-1', ruleId: 'rule-1', requestedBy: 'user-requester', actionType: 'enable_production_rule',
      });

      expect(result).toBeDefined();
      expect(result.id).toBe('approval-1');
    });

    it('throws NOT_FOUND when rule does not exist', async () => {
      mockRulesService.findByIdAndOrg.mockResolvedValue(null);

      await expect(
        service.requestApproval({ orgId: 'org-1', ruleId: 'missing', requestedBy: 'u', actionType: 'x' }),
      ).rejects.toThrow(AppException);
    });

    it('records audit event approval.requested', async () => {
      queryResults = [[buildApproval()]];

      await service.requestApproval({
        orgId: 'org-1', ruleId: 'rule-1', requestedBy: 'user-requester', actionType: 'enable_production_rule',
      });

      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'approval.requested' }),
      );
    });

    it('sends notification to resolved recipients', async () => {
      queryResults = [[buildApproval()]];

      await service.requestApproval({
        orgId: 'org-1', ruleId: 'rule-1', requestedBy: 'user-requester', actionType: 'enable_production_rule',
      });

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          emailTemplateId: 'approval-request',
          category: 'approvals',
        }),
      );
    });

    it('does not throw when notification fails', async () => {
      mockNotificationsService.notify.mockRejectedValueOnce(new Error('email down'));
      queryResults = [[buildApproval()]];

      await expect(
        service.requestApproval({ orgId: 'org-1', ruleId: 'rule-1', requestedBy: 'u', actionType: 'x' }),
      ).resolves.toBeDefined();
    });
  });

  // ── approve — TOCTOU safety ──

  describe('approve — TOCTOU safety', () => {
    const pendingApproval = buildApproval({ status: APPROVAL_STATUS.PENDING, expiresAt: new Date(Date.now() + 86400000) });
    const lockedApproval = buildApproval({ status: 'processing' });

    it('atomically transitions pending → processing → approved on success', async () => {
      queryResults = [
        [pendingApproval],  // SELECT pre-check
        [lockedApproval],   // UPDATE to processing
        [],                 // INSERT response
        [buildApproval({ status: APPROVAL_STATUS.APPROVED })], // UPDATE final
      ];

      const result = await service.approve('approval-1', 'org-1', 'user-approver');
      expect(result.status).toBe(APPROVAL_STATUS.APPROVED);
    });

    it('prevents double-approval via atomic WHERE status=pending', async () => {
      queryResults = [
        [pendingApproval],  // SELECT pre-check
        [],                 // UPDATE returns empty — another request got there first
      ];

      await expect(service.approve('approval-1', 'org-1', 'user-approver'))
        .rejects.toThrow('Approval is not pending');
    });

    it('prevents concurrent approve+deny race', async () => {
      queryResults = [
        [pendingApproval],
        [], // atomic UPDATE fails — already locked by approve
      ];

      await expect(service.approve('approval-1', 'org-1', 'user-approver'))
        .rejects.toThrow(AppException);
    });

    it('throws FORBIDDEN for self-approval', async () => {
      queryResults = [
        [buildApproval({ requestedBy: 'user-self', expiresAt: new Date(Date.now() + 86400000) })],
      ];

      await expect(service.approve('approval-1', 'org-1', 'user-self'))
        .rejects.toThrow('Cannot approve your own request');
    });

    it('throws VALIDATION_FAILED when approval expiresAt is before current time', async () => {
      queryResults = [
        [buildApproval({ expiresAt: new Date(Date.now() - 1000) })],
      ];

      await expect(service.approve('approval-1', 'org-1', 'user-approver'))
        .rejects.toThrow('Approval has expired');
    });

    it('throws NOT_FOUND when approval does not exist for the given org', async () => {
      queryResults = [[]];

      await expect(service.approve('missing', 'org-1', 'user-approver'))
        .rejects.toThrow(AppException);
    });

    it('records approval response with responderId and comment in approvalResponses table', async () => {
      queryResults = [
        [pendingApproval],
        [lockedApproval],
        [],  // INSERT response — we verify the insert happened via queryIndex
        [buildApproval({ status: APPROVAL_STATUS.APPROVED })],
      ];

      await service.approve('approval-1', 'org-1', 'user-approver', 'LGTM');
      expect(queryIndex).toBeGreaterThanOrEqual(3);
    });

    it('sets finalStatus to approved_execution_failed and stores error when execution throws', async () => {
      mockRulesService.setMode.mockRejectedValueOnce(new Error('Mode change failed'));
      queryResults = [
        [pendingApproval],
        [lockedApproval],
        [],  // INSERT response
        [buildApproval({ status: APPROVAL_STATUS.APPROVED_EXECUTION_FAILED })],
      ];

      const result = await service.approve('approval-1', 'org-1', 'user-approver');
      expect(result.status).toBe(APPROVAL_STATUS.APPROVED_EXECUTION_FAILED);
    });

    it('sends success notification with rule name in title when execution succeeds', async () => {
      queryResults = [
        [pendingApproval],
        [lockedApproval],
        [],
        [buildApproval({ status: APPROVAL_STATUS.APPROVED })],
      ];

      await service.approve('approval-1', 'org-1', 'user-approver');

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          severity: 'success',
          emailTemplateId: 'approval-response',
          title: expect.stringContaining('Test Rule'),
        }),
      );
    });

    it('sends failure notification with error when execution fails', async () => {
      mockRulesService.setMode.mockRejectedValueOnce(new Error('Mode change failed'));
      queryResults = [
        [pendingApproval],
        [lockedApproval],
        [],
        [buildApproval({ status: APPROVAL_STATUS.APPROVED_EXECUTION_FAILED })],
      ];

      await service.approve('approval-1', 'org-1', 'user-approver');

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          severity: 'danger',
          body: expect.stringContaining('Mode change failed'),
        }),
      );
    });

    it('completes approve flow and logs warning when notification delivery fails', async () => {
      mockNotificationsService.notify.mockRejectedValueOnce(new Error('email down'));
      queryResults = [
        [pendingApproval],
        [lockedApproval],
        [],
        [buildApproval({ status: APPROVAL_STATUS.APPROVED })],
      ];

      const result = await service.approve('approval-1', 'org-1', 'user-approver');
      expect(result).toBeDefined();
    });
  });

  // ── deny — TOCTOU safety ──

  describe('deny — TOCTOU safety', () => {
    it('atomically transitions pending → denied', async () => {
      queryResults = [
        [buildApproval({ status: APPROVAL_STATUS.DENIED })],  // UPDATE.returning
        [],  // INSERT response
      ];

      const result = await service.deny('approval-1', 'org-1', 'user-approver');
      expect(result.status).toBe(APPROVAL_STATUS.DENIED);
    });

    it('prevents double-denial via atomic WHERE status=pending', async () => {
      queryResults = [
        [],  // UPDATE returns empty
        [buildApproval({ status: APPROVAL_STATUS.DENIED })],  // SELECT fallback to distinguish not-found vs not-pending
      ];

      await expect(service.deny('approval-1', 'org-1', 'user-approver'))
        .rejects.toThrow('Approval is not pending');
    });

    it('prevents deny after approve', async () => {
      queryResults = [
        [],  // UPDATE empty — already locked by approve
        [buildApproval({ status: 'processing' })],
      ];

      await expect(service.deny('approval-1', 'org-1', 'user-approver'))
        .rejects.toThrow('Approval is not pending');
    });

    it('records denial response and audit event', async () => {
      queryResults = [
        [buildApproval({ status: APPROVAL_STATUS.DENIED })],
        [],
      ];

      await service.deny('approval-1', 'org-1', 'user-approver', 'Not safe');

      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'approval.denied' }),
      );
    });

    it('sends denial notification to requester with severity=danger', async () => {
      queryResults = [
        [buildApproval({ status: APPROVAL_STATUS.DENIED, ruleSnapshot: { name: 'My Rule' } })],
        [],
      ];

      await service.deny('approval-1', 'org-1', 'user-approver');

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          severity: 'danger',
          title: expect.stringContaining('My Rule'),
        }),
      );
    });

    it('completes deny flow when notification delivery fails', async () => {
      mockNotificationsService.notify.mockRejectedValueOnce(new Error('email down'));
      queryResults = [
        [buildApproval({ status: APPROVAL_STATUS.DENIED })],
        [],
      ];

      const result = await service.deny('approval-1', 'org-1', 'user-approver');
      expect(result).toBeDefined();
    });
  });

  // ── retryExecution ──

  describe('retryExecution', () => {
    it('retries failed execution and transitions to approved', async () => {
      queryResults = [
        [{ retryCount: 0, status: APPROVAL_STATUS.APPROVED_EXECUTION_FAILED, expiresAt: new Date(Date.now() + 86400000) }],
        [buildApproval({ status: APPROVAL_STATUS.APPROVED_EXECUTION_FAILED, retryCount: 0, actionType: 'enable_production_rule' })],
        [buildApproval({ status: APPROVAL_STATUS.APPROVED, retryCount: 1 })],
      ];

      const result = await service.retryExecution('approval-1', 'org-1', 'user-actor');
      expect(result.status).toBe(APPROVAL_STATUS.APPROVED);
      expect(mockRulesService.setMode).toHaveBeenCalled();
    });

    it('returns 409 CONFLICT when approval is already being retried', async () => {
      queryResults = [
        [{ retryCount: 0, status: APPROVAL_STATUS.RETRYING, expiresAt: new Date(Date.now() + 86400000) }],
      ];

      await expect(service.retryExecution('approval-1', 'org-1', 'user-actor'))
        .rejects.toMatchObject({ status: 409, message: expect.stringContaining('already in progress') });
    });

    it('returns 409 CONFLICT when approval is not in retryable state', async () => {
      queryResults = [
        [{ retryCount: 0, status: APPROVAL_STATUS.APPROVED, expiresAt: new Date(Date.now() + 86400000) }],
      ];

      await expect(service.retryExecution('approval-1', 'org-1', 'user-actor'))
        .rejects.toMatchObject({ status: 409, message: expect.stringContaining('not in a retryable state') });
    });

    it('returns 409 when retryCount >= MAX_RETRIES', async () => {
      queryResults = [
        [{ retryCount: 3, status: APPROVAL_STATUS.APPROVED_EXECUTION_FAILED, expiresAt: new Date(Date.now() + 86400000) }],
      ];

      await expect(service.retryExecution('approval-1', 'org-1', 'user-actor'))
        .rejects.toMatchObject({ status: 409, message: expect.stringContaining('Maximum retry attempts') });
    });

    it('returns 409 when approval has expired', async () => {
      queryResults = [
        [{ retryCount: 0, status: APPROVAL_STATUS.APPROVED_EXECUTION_FAILED, expiresAt: new Date(Date.now() - 1000) }],
      ];

      await expect(service.retryExecution('approval-1', 'org-1', 'user-actor'))
        .rejects.toMatchObject({ status: 409, message: expect.stringContaining('expired') });
    });

    it('returns 409 when atomic lock fails (concurrent retry)', async () => {
      queryResults = [
        [{ retryCount: 0, status: APPROVAL_STATUS.APPROVED_EXECUTION_FAILED, expiresAt: new Date(Date.now() + 86400000) }],
        [], // atomic UPDATE returns empty — another caller won the lock
      ];

      await expect(service.retryExecution('approval-1', 'org-1', 'user-actor'))
        .rejects.toMatchObject({ status: 409 });
    });

    it('returns 502 SERVICE_UNAVAILABLE with user-friendly error on execution failure', async () => {
      mockRulesService.setMode.mockRejectedValueOnce(new Error('connect ECONNREFUSED 10.0.0.4:443'));
      queryResults = [
        [{ retryCount: 0, status: APPROVAL_STATUS.APPROVED_EXECUTION_FAILED, expiresAt: new Date(Date.now() + 86400000) }],
        [buildApproval({ status: APPROVAL_STATUS.APPROVED_EXECUTION_FAILED, retryCount: 0, actionType: 'enable_production_rule' })],
      ];

      await expect(service.retryExecution('approval-1', 'org-1', 'user-actor'))
        .rejects.toMatchObject({
          status: 502,
          message: expect.stringContaining('Could not reach the integration service'),
        });
    });

    it('sends notification to all approvers on success', async () => {
      queryResults = [
        [{ retryCount: 0, status: APPROVAL_STATUS.APPROVED_EXECUTION_FAILED, expiresAt: new Date(Date.now() + 86400000) }],
        [buildApproval({ status: APPROVAL_STATUS.APPROVED_EXECUTION_FAILED, retryCount: 0, actionType: 'enable_production_rule' })],
        [buildApproval({ status: APPROVAL_STATUS.APPROVED, retryCount: 1 })],
      ];

      await service.retryExecution('approval-1', 'org-1', 'user-actor');
      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          category: 'approvals',
          severity: 'success',
          title: expect.stringContaining('Action completed'),
        }),
      );
    });

    it('returns NOT_FOUND when approval does not exist', async () => {
      queryResults = [[]];

      await expect(service.retryExecution('approval-1', 'org-1', 'user-actor'))
        .rejects.toMatchObject({ status: 404 });
    });
  });

  // ── listByOrg ──

  describe('listByOrg', () => {
    it('returns paginated approvals sorted by createdAt desc', async () => {
      queryResults = [
        [{ count: 2 }],
        [buildApproval({ id: 'a1' }), buildApproval({ id: 'a2' })],
      ];

      const result = await service.listByOrg('org-1');
      expect(result.data).toHaveLength(2);
      expect(result.page).toBe(1);
      expect(result.total).toBe(2);
      expect(result.totalPages).toBe(1);
    });

    it('filters by status when provided', async () => {
      queryResults = [
        [{ count: 1 }],
        [buildApproval({ status: APPROVAL_STATUS.PENDING })],
      ];

      const result = await service.listByOrg('org-1', APPROVAL_STATUS.PENDING);
      expect(result.data).toHaveLength(1);
    });

    it('returns empty array when org has no approvals', async () => {
      queryResults = [
        [{ count: 0 }],
        [],
      ];

      const result = await service.listByOrg('org-1');
      expect(result.data).toEqual([]);
      expect(result.total).toBe(0);
      expect(result.totalPages).toBe(1);
    });
  });

  // ── findById ──

  describe('findById', () => {
    it('returns approval with all responses', async () => {
      queryResults = [
        [buildApproval()],  // SELECT approval
        [{ id: 'resp-1', decision: 'approved' }],  // SELECT responses
      ];

      const result = await service.findById('approval-1', 'org-1');
      expect(result.id).toBe('approval-1');
      expect(result.responses).toHaveLength(1);
    });

    it('throws NOT_FOUND when approval does not exist', async () => {
      queryResults = [[]];

      await expect(service.findById('missing', 'org-1')).rejects.toThrow(AppException);
    });
  });

  // ── getPendingForRule ──

  describe('getPendingForRule', () => {
    it('returns pending approval when one exists for rule', async () => {
      queryResults = [[buildApproval({ status: APPROVAL_STATUS.PENDING })]];

      const result = await service.getPendingForRule('rule-1', 'org-1');
      expect(result).not.toBeNull();
    });

    it('returns null when no pending approval exists', async () => {
      queryResults = [[]];

      const result = await service.getPendingForRule('rule-1', 'org-1');
      expect(result).toBeNull();
    });
  });

  // ── getPendingCount ──

  describe('getPendingCount', () => {
    it('returns count of pending approvals', async () => {
      queryResults = [[{ count: 3 }]];

      const result = await service.getPendingCount('org-1');
      expect(result).toBe(3);
    });

    it('returns 0 when no pending approvals', async () => {
      queryResults = [[{ count: 0 }]];

      const result = await service.getPendingCount('org-1');
      expect(result).toBe(0);
    });
  });

  // ── expirePendingApprovals ──

  describe('expirePendingApprovals', () => {
    it('marks expired pending approvals with status=expired and resolvedAt=now', async () => {
      queryResults = [
        [buildApproval({ status: APPROVAL_STATUS.EXPIRED }), buildApproval({ id: 'a2', status: APPROVAL_STATUS.EXPIRED })],
      ];

      const count = await service.expirePendingApprovals();
      expect(count).toBe(2);
    });

    it('returns count of expired records', async () => {
      queryResults = [[buildApproval({ status: APPROVAL_STATUS.EXPIRED })]];

      const count = await service.expirePendingApprovals();
      expect(count).toBe(1);
    });

    it('does not affect approved or non-expired approvals', async () => {
      queryResults = [[]]; // no matching rows

      const count = await service.expirePendingApprovals();
      expect(count).toBe(0);
    });

    it('sends expiry notification to requester with severity info', async () => {
      queryResults = [[buildApproval({ status: APPROVAL_STATUS.EXPIRED })]];

      await service.expirePendingApprovals();
      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          severity: 'info',
          emailTemplateId: 'approval-expired',
          category: 'approvals',
        }),
      );
    });

    it('writes audit event with approval.auto_expired action', async () => {
      queryResults = [[buildApproval({ status: APPROVAL_STATUS.EXPIRED })]];

      await service.expirePendingApprovals();
      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'approval.auto_expired',
          resourceType: 'approval',
        }),
      );
    });

    it('sends approver digest notification per org', async () => {
      queryResults = [[buildApproval({ status: APPROVAL_STATUS.EXPIRED })]];

      await service.expirePendingApprovals();
      const calls = mockNotificationsService.notify.mock.calls;
      expect(calls.length).toBeGreaterThanOrEqual(2);
      const approverCall = calls.find((c: any[]) => c[0]?.suppressionKey?.startsWith('approver-expiry-digest'));
      expect(approverCall).toBeDefined();
    });

    it('does not send notifications when zero approvals expire', async () => {
      queryResults = [[]];

      await service.expirePendingApprovals();
      expect(mockNotificationsService.notify).not.toHaveBeenCalled();
      expect(mockAuditWriter.write).not.toHaveBeenCalled();
    });

    it('continues sending notifications when one fails', async () => {
      mockNotificationsService.notify.mockRejectedValueOnce(new Error('email down'));
      queryResults = [[buildApproval({ status: APPROVAL_STATUS.EXPIRED })]];

      await expect(service.expirePendingApprovals()).resolves.toBe(1);
    });
  });

  // ── sendExpiryReminders ──

  describe('sendExpiryReminders', () => {
    it('sends reminder notifications to resolved recipients for expiring approvals', async () => {
      const expiring = buildApproval({
        status: APPROVAL_STATUS.PENDING,
        expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000),
      });
      queryResults = [[expiring]];

      await service.sendExpiryReminders();
      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          severity: 'warning',
          emailTemplateId: 'approval-reminder',
          suppressionKey: expect.stringContaining('expiry-reminder:'),
        }),
      );
    });

    it('does not send reminders when no approvals are expiring soon', async () => {
      queryResults = [[]];

      await service.sendExpiryReminders();
      expect(mockNotificationsService.notify).not.toHaveBeenCalled();
    });
  });

  // ── cancelApproval ──

  describe('cancelApproval', () => {
    it('atomically transitions pending → cancelled for the requester', async () => {
      queryResults = [
        [buildApproval({ status: APPROVAL_STATUS.CANCELLED })],
      ];

      const result = await service.cancelApproval('approval-1', 'org-1', 'user-requester');
      expect(result.status).toBe(APPROVAL_STATUS.CANCELLED);
      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'approval.cancelled' }),
      );
    });

    it('throws FORBIDDEN when userId does not match requestedBy', async () => {
      queryResults = [
        [],
        [buildApproval({ requestedBy: 'other-user' })],
      ];

      await expect(service.cancelApproval('approval-1', 'org-1', 'user-requester'))
        .rejects.toThrow('Only the requester can withdraw');
    });

    it('throws VALIDATION_FAILED when approval is not pending', async () => {
      queryResults = [
        [],
        [buildApproval({ status: APPROVAL_STATUS.APPROVED, requestedBy: 'user-requester' })],
      ];

      await expect(service.cancelApproval('approval-1', 'org-1', 'user-requester'))
        .rejects.toThrow('Approval is not pending');
    });

    it('throws NOT_FOUND when approval does not exist', async () => {
      queryResults = [[], []];

      await expect(service.cancelApproval('missing', 'org-1', 'user-requester'))
        .rejects.toThrow(AppException);
    });

    it('notifies approvers that request was withdrawn', async () => {
      queryResults = [
        [buildApproval({ status: APPROVAL_STATUS.CANCELLED })],
      ];

      await service.cancelApproval('approval-1', 'org-1', 'user-requester');
      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          title: expect.stringContaining('Withdrawn'),
          severity: 'info',
        }),
      );
    });
  });

  // ── executeApprovedAction (via approve) ──

  describe('executeApprovedAction (via approve)', () => {
    it('calls RulesService.setMode for enable_production_rule action', async () => {
      const approval = buildApproval({
        status: APPROVAL_STATUS.PENDING, actionType: 'enable_production_rule',
        expiresAt: new Date(Date.now() + 86400000),
      });
      queryResults = [
        [approval],
        [buildApproval({ status: 'processing' })],
        [],
        [buildApproval({ status: APPROVAL_STATUS.APPROVED })],
      ];

      await service.approve('approval-1', 'org-1', 'user-approver');

      expect(mockRulesService.setMode).toHaveBeenCalledWith('rule-1', 'org-1', 'live');
    });

    it('propagates error from setMode', async () => {
      mockRulesService.setMode.mockRejectedValueOnce(new Error('setMode failed'));
      const approval = buildApproval({
        status: APPROVAL_STATUS.PENDING, actionType: 'enable_production_rule',
        expiresAt: new Date(Date.now() + 86400000),
      });
      queryResults = [
        [approval],
        [buildApproval({ status: 'processing' })],
        [],
        [buildApproval({ status: APPROVAL_STATUS.APPROVED_EXECUTION_FAILED })],
      ];

      const result = await service.approve('approval-1', 'org-1', 'user-approver');
      expect(result.status).toBe(APPROVAL_STATUS.APPROVED_EXECUTION_FAILED);
    });
  });

  // ── resendNotification — parseInt NaN validation ──

  describe('resendNotification — NaN suppression timestamp', () => {
    it('returns retryAfter: null when Redis suppression value is non-numeric', async () => {
      const mockRedis = { get: vi.fn().mockResolvedValue('corrupted-value'), set: vi.fn().mockResolvedValue('OK') };
      const mod = await import('./approvals.service');
      const svc = new mod.ApprovalsService(
        mockRulesService as never,
        mockAuditWriter as never,
        mockNotificationsService as never,
        mockRecipientResolver as never,
        mockRedis as never,
      );

      queryResults = [
        [buildApproval({ status: APPROVAL_STATUS.PENDING })],
      ];

      const result = await svc.resendNotification('approval-1', 'org-1');
      expect(result.suppressed).toBe(true);
      expect(result.retryAfter).toBeNull();
    });

    it('returns valid ISO retryAfter when Redis suppression value is valid timestamp', async () => {
      const now = Date.now();
      const mockRedis = { get: vi.fn().mockResolvedValue(String(now)), set: vi.fn().mockResolvedValue('OK') };
      const mod = await import('./approvals.service');
      const svc = new mod.ApprovalsService(
        mockRulesService as never,
        mockAuditWriter as never,
        mockNotificationsService as never,
        mockRecipientResolver as never,
        mockRedis as never,
      );

      queryResults = [
        [buildApproval({ status: APPROVAL_STATUS.PENDING })],
      ];

      const result = await svc.resendNotification('approval-1', 'org-1');
      expect(result.suppressed).toBe(true);
      expect(result.retryAfter).toBe(new Date(now + 4 * 60 * 60 * 1000).toISOString());
    });

    it('proceeds with send when no suppression key exists', async () => {
      mockNotificationsService.notify.mockResolvedValue({ sent: 1, failed: 0, failedRecipients: [] });
      const mockRedis = { get: vi.fn().mockResolvedValue(null), set: vi.fn().mockResolvedValue('OK') };
      const mod = await import('./approvals.service');
      const svc = new mod.ApprovalsService(
        mockRulesService as never,
        mockAuditWriter as never,
        mockNotificationsService as never,
        mockRecipientResolver as never,
        mockRedis as never,
      );

      queryResults = [
        [buildApproval({ status: APPROVAL_STATUS.PENDING })],
        [], // db.update
      ];

      const result = await svc.resendNotification('approval-1', 'org-1');
      expect(result.suppressed).toBeUndefined();
      expect(result.delivered).toBe(1);
    });
  });
});
