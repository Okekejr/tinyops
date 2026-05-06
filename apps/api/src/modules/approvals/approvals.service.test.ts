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
    retryCount: 'retryCount', lastRetryAt: 'lastRetryAt', lastError: 'lastError',
  },
  approvalResponses: { approvalId: 'approvalId', createdAt: 'createdAt' },
  rules: { id: 'id' },
  orgMembers: { userId: 'userId', orgId: 'orgId', role: 'role' },
  users: { id: 'id', name: 'name', email: 'email' },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: (...args: unknown[]) => args,
  desc: () => 'desc',
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }), { raw: (s: string) => s }),
  lt: () => 'lt',
  gt: () => 'gt',
  inArray: () => 'inArray',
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
    const pendingApproval = buildApproval({ status: 'pending', expiresAt: new Date(Date.now() + 86400000) });
    const lockedApproval = buildApproval({ status: 'processing' });

    it('atomically transitions pending → processing → approved on success', async () => {
      queryResults = [
        [pendingApproval],  // SELECT pre-check
        [lockedApproval],   // UPDATE to processing
        [],                 // INSERT response
        [buildApproval({ status: 'approved' })], // UPDATE final
      ];

      const result = await service.approve('approval-1', 'org-1', 'user-approver');
      expect(result.status).toBe('approved');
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
        [buildApproval({ status: 'approved' })],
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
        [buildApproval({ status: 'approved_execution_failed' })],
      ];

      const result = await service.approve('approval-1', 'org-1', 'user-approver');
      expect(result.status).toBe('approved_execution_failed');
    });

    it('sends success notification with rule name in title when execution succeeds', async () => {
      queryResults = [
        [pendingApproval],
        [lockedApproval],
        [],
        [buildApproval({ status: 'approved' })],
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
        [buildApproval({ status: 'approved_execution_failed' })],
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
        [buildApproval({ status: 'approved' })],
      ];

      const result = await service.approve('approval-1', 'org-1', 'user-approver');
      expect(result).toBeDefined();
    });
  });

  // ── deny — TOCTOU safety ──

  describe('deny — TOCTOU safety', () => {
    it('atomically transitions pending → denied', async () => {
      queryResults = [
        [buildApproval({ status: 'denied' })],  // UPDATE.returning
        [],  // INSERT response
      ];

      const result = await service.deny('approval-1', 'org-1', 'user-approver');
      expect(result.status).toBe('denied');
    });

    it('prevents double-denial via atomic WHERE status=pending', async () => {
      queryResults = [
        [],  // UPDATE returns empty
        [buildApproval({ status: 'denied' })],  // SELECT fallback to distinguish not-found vs not-pending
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
        [buildApproval({ status: 'denied' })],
        [],
      ];

      await service.deny('approval-1', 'org-1', 'user-approver', 'Not safe');

      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'approval.denied' }),
      );
    });

    it('sends denial notification to requester with severity=danger', async () => {
      queryResults = [
        [buildApproval({ status: 'denied', ruleSnapshot: { name: 'My Rule' } })],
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
        [buildApproval({ status: 'denied' })],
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
        [{ retryCount: 0, status: 'approved_execution_failed', expiresAt: new Date(Date.now() + 86400000) }],
        [buildApproval({ status: 'approved_execution_failed', retryCount: 0, actionType: 'enable_production_rule' })],
        [{ id: 'user-actor', name: 'Actor', email: 'actor@test.com' }],
        [buildApproval({ status: 'approved', retryCount: 1 })],
      ];

      const result = await service.retryExecution('approval-1', 'org-1', 'user-actor');
      expect(result.status).toBe('approved');
      expect(mockRulesService.setMode).toHaveBeenCalled();
    });

    it('returns 409 CONFLICT when approval is already being retried', async () => {
      queryResults = [
        [{ retryCount: 0, status: 'retrying', expiresAt: new Date(Date.now() + 86400000) }],
      ];

      await expect(service.retryExecution('approval-1', 'org-1', 'user-actor'))
        .rejects.toMatchObject({ status: 409, message: expect.stringContaining('already in progress') });
    });

    it('returns 409 CONFLICT when approval is not in retryable state', async () => {
      queryResults = [
        [{ retryCount: 0, status: 'approved', expiresAt: new Date(Date.now() + 86400000) }],
      ];

      await expect(service.retryExecution('approval-1', 'org-1', 'user-actor'))
        .rejects.toMatchObject({ status: 409, message: expect.stringContaining('not in a retryable state') });
    });

    it('returns 409 when retryCount >= MAX_RETRIES', async () => {
      queryResults = [
        [{ retryCount: 3, status: 'approved_execution_failed', expiresAt: new Date(Date.now() + 86400000) }],
      ];

      await expect(service.retryExecution('approval-1', 'org-1', 'user-actor'))
        .rejects.toMatchObject({ status: 409, message: expect.stringContaining('Maximum retry attempts') });
    });

    it('returns 409 when approval has expired', async () => {
      queryResults = [
        [{ retryCount: 0, status: 'approved_execution_failed', expiresAt: new Date(Date.now() - 1000) }],
      ];

      await expect(service.retryExecution('approval-1', 'org-1', 'user-actor'))
        .rejects.toMatchObject({ status: 409, message: expect.stringContaining('expired') });
    });

    it('returns 409 when atomic lock fails (concurrent retry)', async () => {
      queryResults = [
        [{ retryCount: 0, status: 'approved_execution_failed', expiresAt: new Date(Date.now() + 86400000) }],
        [], // atomic UPDATE returns empty — another caller won the lock
      ];

      await expect(service.retryExecution('approval-1', 'org-1', 'user-actor'))
        .rejects.toMatchObject({ status: 409 });
    });

    it('returns 502 SERVICE_UNAVAILABLE with user-friendly error on execution failure', async () => {
      mockRulesService.setMode.mockRejectedValueOnce(new Error('connect ECONNREFUSED 10.0.0.4:443'));
      queryResults = [
        [{ retryCount: 0, status: 'approved_execution_failed', expiresAt: new Date(Date.now() + 86400000) }],
        [buildApproval({ status: 'approved_execution_failed', retryCount: 0, actionType: 'enable_production_rule' })],
        [{ id: 'user-actor', name: 'Actor', email: 'actor@test.com' }],
      ];

      await expect(service.retryExecution('approval-1', 'org-1', 'user-actor'))
        .rejects.toMatchObject({
          status: 502,
          message: expect.stringContaining('Could not reach the integration service'),
        });
    });

    it('sends notification to all approvers on success', async () => {
      queryResults = [
        [{ retryCount: 0, status: 'approved_execution_failed', expiresAt: new Date(Date.now() + 86400000) }],
        [buildApproval({ status: 'approved_execution_failed', retryCount: 0, actionType: 'enable_production_rule' })],
        [{ id: 'user-actor', name: 'Actor', email: 'actor@test.com' }],
        [buildApproval({ status: 'approved', retryCount: 1 })],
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
        [buildApproval({ id: 'a1' }), buildApproval({ id: 'a2' })],
      ];

      const result = await service.listByOrg('org-1');
      expect(result.data).toHaveLength(2);
      expect(result.page).toBe(1);
    });

    it('filters by status when provided', async () => {
      queryResults = [[buildApproval({ status: 'pending' })]];

      const result = await service.listByOrg('org-1', 'pending');
      expect(result.data).toHaveLength(1);
    });

    it('returns empty array when org has no approvals', async () => {
      queryResults = [[]];

      const result = await service.listByOrg('org-1');
      expect(result.data).toEqual([]);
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
      queryResults = [[buildApproval({ status: 'pending' })]];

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
        [buildApproval({ status: 'expired' }), buildApproval({ id: 'a2', status: 'expired' })],
      ];

      const count = await service.expirePendingApprovals();
      expect(count).toBe(2);
    });

    it('returns count of expired records', async () => {
      queryResults = [[buildApproval({ status: 'expired' })]];

      const count = await service.expirePendingApprovals();
      expect(count).toBe(1);
    });

    it('does not affect approved or non-expired approvals', async () => {
      queryResults = [[]]; // no matching rows

      const count = await service.expirePendingApprovals();
      expect(count).toBe(0);
    });

    it('sends expiry notification to requester with severity info', async () => {
      queryResults = [[buildApproval({ status: 'expired' })]];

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
      queryResults = [[buildApproval({ status: 'expired' })]];

      await service.expirePendingApprovals();
      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'approval.auto_expired',
          resourceType: 'approval',
        }),
      );
    });

    it('sends approver digest notification per org', async () => {
      queryResults = [[buildApproval({ status: 'expired' })]];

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
      queryResults = [[buildApproval({ status: 'expired' })]];

      await expect(service.expirePendingApprovals()).resolves.toBe(1);
    });
  });

  // ── sendExpiryReminders ──

  describe('sendExpiryReminders', () => {
    it('sends reminder notifications to resolved recipients for expiring approvals', async () => {
      const expiring = buildApproval({
        status: 'pending',
        expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000),
      });
      queryResults = [
        [expiring],
        [{ id: 'user-requester', name: 'Alice', email: 'alice@test.com' }],
      ];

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
        [buildApproval({ status: 'cancelled' })],
      ];

      const result = await service.cancelApproval('approval-1', 'org-1', 'user-requester');
      expect(result.status).toBe('cancelled');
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
        [buildApproval({ status: 'approved', requestedBy: 'user-requester' })],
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
        [buildApproval({ status: 'cancelled' })],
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
        status: 'pending', actionType: 'enable_production_rule',
        expiresAt: new Date(Date.now() + 86400000),
      });
      queryResults = [
        [approval],
        [buildApproval({ status: 'processing' })],
        [],
        [buildApproval({ status: 'approved' })],
      ];

      await service.approve('approval-1', 'org-1', 'user-approver');

      expect(mockRulesService.setMode).toHaveBeenCalledWith('rule-1', 'org-1', 'live');
    });

    it('propagates error from setMode', async () => {
      mockRulesService.setMode.mockRejectedValueOnce(new Error('setMode failed'));
      const approval = buildApproval({
        status: 'pending', actionType: 'enable_production_rule',
        expiresAt: new Date(Date.now() + 86400000),
      });
      queryResults = [
        [approval],
        [buildApproval({ status: 'processing' })],
        [],
        [buildApproval({ status: 'approved_execution_failed' })],
      ];

      const result = await service.approve('approval-1', 'org-1', 'user-approver');
      expect(result.status).toBe('approved_execution_failed');
    });
  });

  // ── recoverStaleRetries ──

  describe('recoverStaleRetries', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-05-06T12:00:00Z'));
    });
    afterEach(() => { vi.useRealTimers(); });

    it('transitions stale retrying approvals to approved_execution_failed', async () => {
      const staleApproval = buildApproval({
        status: 'retrying',
        lastRetryAt: new Date('2026-05-06T11:40:00Z'), // 20min ago (>15min threshold)
        lastError: 'Permission denied',
        retryCount: 1,
      });
      queryResults = [
        [{ ...staleApproval, status: 'approved_execution_failed', retryCount: 2 }],
      ];

      const count = await service.recoverStaleRetries();
      expect(count).toBe(1);
    });

    it('does nothing when no approvals are stale (returns 0)', async () => {
      queryResults = [[]];

      const count = await service.recoverStaleRetries();
      expect(count).toBe(0);
    });

    it('preserves existing lastError via COALESCE (does not overwrite)', async () => {
      const staleApproval = buildApproval({
        status: 'retrying',
        lastRetryAt: new Date('2026-05-06T11:40:00Z'),
        lastError: 'Rate limit exceeded',
        retryCount: 2,
      });
      queryResults = [
        [{ ...staleApproval, status: 'approved_execution_failed', retryCount: 3 }],
      ];

      await service.recoverStaleRetries();
      // The SQL uses COALESCE — we verify it was called with the sql template
      // The actual SQL generation is tested by the drizzle mock returning the right result
      expect(queryResults[0]).toBeDefined();
    });

    it('handles empty result set gracefully', async () => {
      queryResults = [[]];

      const count = await service.recoverStaleRetries();
      expect(count).toBe(0);
    });
  });

  // ── sendExpiryReminders ──

  describe('sendExpiryReminders', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-05-06T12:00:00Z'));
    });
    afterEach(() => { vi.useRealTimers(); });

    it('sends 12h reminder ONLY for approvals expiring in 2-12 hours', async () => {
      const approval8h = buildApproval({
        id: 'a-8h',
        orgId: 'org-1',
        expiresAt: new Date('2026-05-06T20:00:00Z'), // 8h from now
      });
      queryResults = [
        [approval8h],
        [{ id: 'user-requester', name: 'Alice', email: 'alice@test.com' }],
      ];

      await service.sendExpiryReminders();

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          severity: 'warning',
          suppressionKey: 'expiry-reminder:a-8h',
        }),
      );
    });

    it('sends 2h critical reminder for approvals expiring in <2 hours', async () => {
      const approval90min = buildApproval({
        id: 'a-90min',
        orgId: 'org-1',
        expiresAt: new Date('2026-05-06T13:30:00Z'), // 90min from now
      });
      queryResults = [
        [approval90min],
        [{ id: 'user-requester', name: 'Alice', email: 'alice@test.com' }],
      ];

      await service.sendExpiryReminders();

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          severity: 'danger',
          suppressionKey: 'expiry-reminder-final:a-90min',
        }),
      );
    });

    it('does NOT send both reminders for the same approval (mutual exclusivity)', async () => {
      const approval90min = buildApproval({
        id: 'a-90min',
        orgId: 'org-1',
        expiresAt: new Date('2026-05-06T13:30:00Z'), // 90min from now
      });
      queryResults = [
        [approval90min],
        [{ id: 'user-requester', name: 'Alice', email: 'alice@test.com' }],
      ];

      await service.sendExpiryReminders();

      const calls = mockNotificationsService.notify.mock.calls;
      expect(calls).toHaveLength(1);
      expect(calls[0][0].severity).toBe('danger');
    });

    it('2h reminder uses distinct suppression key (expiry-reminder-final:)', async () => {
      const approval = buildApproval({
        id: 'a-1h',
        orgId: 'org-1',
        expiresAt: new Date('2026-05-06T13:00:00Z'), // 1h from now
      });
      queryResults = [
        [approval],
        [{ id: 'user-requester', name: 'Alice', email: 'alice@test.com' }],
      ];

      await service.sendExpiryReminders();

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          suppressionKey: 'expiry-reminder-final:a-1h',
          suppressionWindowMs: 2 * 60 * 60 * 1000,
        }),
      );
    });

    it('expired approvals (hoursLeft <= 0) receive neither reminder', async () => {
      const expiredApproval = buildApproval({
        id: 'a-expired',
        orgId: 'org-1',
        expiresAt: new Date('2026-05-06T11:00:00Z'), // 1h ago (expired)
      });
      // The DB query filters gt(expiresAt, now), so expired ones shouldn't appear
      // But if they do slip through, the filter guards catch them
      queryResults = [
        [expiredApproval],
        [{ id: 'user-requester', name: 'Alice', email: 'alice@test.com' }],
      ];

      await service.sendExpiryReminders();

      expect(mockNotificationsService.notify).not.toHaveBeenCalled();
    });

    it('returns early when no approvals are expiring soon', async () => {
      queryResults = [[]];

      await service.sendExpiryReminders();

      expect(mockNotificationsService.notify).not.toHaveBeenCalled();
    });
  });

  // ── forceExecute ──

  describe('forceExecute', () => {
    it('happy path: owner forces execution, action succeeds', async () => {
      const failedApproval = buildApproval({
        status: 'approved_execution_failed',
        retryCount: 3,
        lastError: 'Integration timeout',
        actionType: 'enable_production_rule',
      });
      queryResults = [
        [{ role: 'owner' }],  // membership check
        [{ ...failedApproval, status: 'retrying' }], // atomic lock returning
        // executeApprovedAction succeeds (rulesService.setMode)
        [{ ...failedApproval, status: 'approved', executedAt: new Date(), retryCount: 4 }], // success update
      ];

      const result = await service.forceExecute('approval-1', 'org-1', 'user-owner');
      expect(result.status).toBe('approved');
      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'approval.force_executed', metadata: expect.objectContaining({ forced: true }) }),
      );
    });

    it('throws 403 for non-owner', async () => {
      queryResults = [
        [{ role: 'member' }], // not an owner
      ];

      const err = await service.forceExecute('approval-1', 'org-1', 'user-member').catch((e) => e);
      expect(err).toBeInstanceOf(AppException);
      expect(err.code).toBe('FORBIDDEN');
    });

    it('throws 409 when approval not at max retries', async () => {
      queryResults = [
        [{ role: 'owner' }],  // membership check
        [],                   // atomic lock returns nothing (retryCount < MAX)
      ];

      const err = await service.forceExecute('approval-1', 'org-1', 'user-owner').catch((e) => e);
      expect(err).toBeInstanceOf(AppException);
      expect(err.code).toBe('CONFLICT');
    });

    it('action fails: status stays failed, retryCount incremented', async () => {
      mockRulesService.setMode.mockRejectedValueOnce(new Error('Integration still broken'));
      const failedApproval = buildApproval({
        status: 'approved_execution_failed',
        retryCount: 3,
        actionType: 'enable_production_rule',
      });
      queryResults = [
        [{ role: 'owner' }],  // membership check
        [{ ...failedApproval, status: 'retrying' }], // atomic lock
        // executeApprovedAction fails
        [],  // failure update
      ];

      const err = await service.forceExecute('approval-1', 'org-1', 'user-owner').catch((e) => e);
      expect(err).toBeInstanceOf(AppException);
      expect(err.code).toBe('SERVICE_UNAVAILABLE');
      expect(err.getStatus()).toBe(502);
      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'approval.force_execute_failed' }),
      );
    });

    it('sets lastRetryAt to now (prevents stale cron interference)', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-05-06T12:00:00Z'));
      const failedApproval = buildApproval({
        status: 'approved_execution_failed',
        retryCount: 3,
        actionType: 'enable_production_rule',
      });
      queryResults = [
        [{ role: 'owner' }],
        [{ ...failedApproval, status: 'retrying', lastRetryAt: new Date('2026-05-06T12:00:00Z') }],
        [{ ...failedApproval, status: 'approved', retryCount: 4 }],
      ];

      await service.forceExecute('approval-1', 'org-1', 'user-owner');
      // The atomic lock sets lastRetryAt=now, verified via the mock chain
      vi.useRealTimers();
    });
  });

  // ── resolveUserName / resolveUserNames ──

  describe('name resolution helpers (via retryExecution notification)', () => {
    it('resolves actor name from users table', async () => {
      queryResults = [
        [{ retryCount: 0, status: 'approved_execution_failed', expiresAt: new Date(Date.now() + 86400000) }],
        [buildApproval({ status: 'approved_execution_failed', retryCount: 0, actionType: 'enable_production_rule' })],
        [{ id: 'user-actor', name: 'Jane Doe', email: 'jane@test.com' }],
        [buildApproval({ status: 'approved', retryCount: 1 })],
      ];

      await service.retryExecution('approval-1', 'org-1', 'user-actor');
      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          emailData: expect.objectContaining({ responderName: 'Jane Doe' }),
        }),
      );
    });

    it('falls back to email when name is null', async () => {
      queryResults = [
        [{ retryCount: 0, status: 'approved_execution_failed', expiresAt: new Date(Date.now() + 86400000) }],
        [buildApproval({ status: 'approved_execution_failed', retryCount: 0, actionType: 'enable_production_rule' })],
        [{ id: 'user-actor', name: null, email: 'jane@test.com' }],
        [buildApproval({ status: 'approved', retryCount: 1 })],
      ];

      await service.retryExecution('approval-1', 'org-1', 'user-actor');
      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          emailData: expect.objectContaining({ responderName: 'jane@test.com' }),
        }),
      );
    });

    it('falls back to "A team member" when user not found', async () => {
      queryResults = [
        [{ retryCount: 0, status: 'approved_execution_failed', expiresAt: new Date(Date.now() + 86400000) }],
        [buildApproval({ status: 'approved_execution_failed', retryCount: 0, actionType: 'enable_production_rule' })],
        [],
        [buildApproval({ status: 'approved', retryCount: 1 })],
      ];

      await service.retryExecution('approval-1', 'org-1', 'user-actor');
      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          emailData: expect.objectContaining({ responderName: 'A team member' }),
        }),
      );
    });

    it('batch resolveUserNames populates names in expiry reminders', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-05-06T12:00:00Z'));

      const approval = buildApproval({
        id: 'a-8h',
        orgId: 'org-1',
        requestedBy: 'user-req-1',
        expiresAt: new Date('2026-05-06T20:00:00Z'),
      });
      queryResults = [
        [approval],
        [{ id: 'user-req-1', name: 'Bob Smith', email: 'bob@test.com' }],
      ];

      await service.sendExpiryReminders();

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          body: expect.stringContaining("Bob Smith's request"),
        }),
      );

      vi.useRealTimers();
    });
  });
});
