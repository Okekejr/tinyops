import { describe, it, expect, vi, beforeEach } from 'vitest';
import { OperationsRetryService } from './operations-retry.service';

let queryResults: unknown[] = [];
let queryIndex = 0;

vi.mock('@tinyops/db', () => {
  const createChain = () => {
    const handler: ProxyHandler<() => void> = {
      get: (_t, prop) => {
        if (prop === 'then') return (resolve: (v: unknown) => void) => Promise.resolve(queryResults[queryIndex++] ?? []).then(resolve);
        return () => new Proxy(() => {}, handler);
      },
      apply: () => new Proxy(() => {}, handler),
    };
    return new Proxy(() => {}, handler);
  };
  const db = { select: createChain, insert: createChain, update: createChain, delete: createChain };
  return { getDb: () => db, failedOperations: {} };
});

vi.mock('drizzle-orm', () => ({
  eq: (...a) => a,
  and: (...a) => a,
  sql: Object.assign((s) => s, { raw: (v) => v }),
}));

vi.mock('../../common/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const mockFailedOps = {
  resolve: vi.fn(),
  markExpired: vi.fn(),
};

const mockIntegrations = {
  executeAction: vi.fn(),
};

const mockAuditWriter = {
  write: vi.fn(),
};

describe('OperationsRetryService', () => {
  let service: OperationsRetryService;

  beforeEach(() => {
    queryResults = [];
    queryIndex = 0;
    vi.clearAllMocks();
    service = new OperationsRetryService(
      mockFailedOps as any,
      mockIntegrations as any,
      mockAuditWriter as any,
    );
  });

  describe('retry', () => {
    const id = 'op-123';
    const orgId = 'org-456';
    const userId = 'user-789';

    it('should successfully claim and retry an operation', async () => {
      const claimedOp = {
        id,
        orgId,
        status: 'open',
        retryable: 'yes',
        retryCount: 1,
        operation: 'limit_reached',
        category: 'policy_enforcement',
        title: 'PR merge blocked',
        context: {},
      };

      queryResults = [
        [claimedOp], // update returning claimed operation
      ];

      mockFailedOps.resolve.mockResolvedValueOnce(undefined);
      mockAuditWriter.write.mockResolvedValueOnce(undefined);

      const result = await service.retry(id, orgId, userId);

      expect(result).toEqual({ success: true });
      expect(mockFailedOps.resolve).toHaveBeenCalledWith(id, orgId, 'retry');
      expect(mockAuditWriter.write).toHaveBeenCalledWith({
        orgId,
        actorId: userId,
        action: 'operations_health.retry_succeeded',
        resourceType: 'failed_operation',
        resourceId: id,
        resourceName: claimedOp.title,
        metadata: { category: claimedOp.category, operation: claimedOp.operation },
      });
    });

    it('should return not_found when operation does not exist', async () => {
      queryResults = [
        [], // update returning nothing (not claimed)
        [], // select returning nothing (operation doesn't exist)
      ];

      const result = await service.retry(id, orgId, userId);

      expect(result).toEqual({ success: false, reason: 'not_found' });
      expect(mockFailedOps.resolve).not.toHaveBeenCalled();
      expect(mockFailedOps.markExpired).not.toHaveBeenCalled();
    });

    it('should return not_retryable when status/retryable conditions do not match', async () => {
      queryResults = [
        [], // update returning nothing (not claimed)
        [{ retryCount: 1, status: 'resolved', retryable: 'no' }], // select returning non-retryable operation
      ];

      const result = await service.retry(id, orgId, userId);

      expect(result).toEqual({ success: false, reason: 'not_retryable' });
      expect(mockFailedOps.resolve).not.toHaveBeenCalled();
      expect(mockFailedOps.markExpired).not.toHaveBeenCalled();
    });

    it('should return max_retries_exceeded and mark expired when retry count is at limit', async () => {
      queryResults = [
        [], // update returning nothing (not claimed due to retryCount >= 3)
        [{ retryCount: 3, status: 'open', retryable: 'yes' }], // select returning operation at max retries
      ];

      mockFailedOps.markExpired.mockResolvedValueOnce(undefined);

      const result = await service.retry(id, orgId, userId);

      expect(result).toEqual({ success: false, reason: 'max_retries_exceeded' });
      expect(mockFailedOps.markExpired).toHaveBeenCalledWith(id, orgId);
      expect(mockFailedOps.resolve).not.toHaveBeenCalled();
    });

    it('should return max_retries_exceeded even if markExpired fails', async () => {
      queryResults = [
        [], // update returning nothing (not claimed due to retryCount >= 3)
        [{ retryCount: 4, status: 'open', retryable: 'yes' }], // select returning operation over max retries
      ];

      mockFailedOps.markExpired.mockRejectedValueOnce(new Error('DB error'));

      const result = await service.retry(id, orgId, userId);

      expect(result).toEqual({ success: false, reason: 'max_retries_exceeded' });
      expect(mockFailedOps.markExpired).toHaveBeenCalledWith(id, orgId);
    });

    it('should return retry_failed when executeRetry throws an error', async () => {
      const claimedOp = {
        id,
        orgId,
        status: 'open',
        retryable: 'yes',
        retryCount: 2,
        operation: 'unsupported_operation',
        category: 'unknown',
        title: 'Unknown operation',
        context: {},
      };

      queryResults = [
        [claimedOp], // update returning claimed operation
      ];

      mockAuditWriter.write.mockResolvedValueOnce(undefined);

      const result = await service.retry(id, orgId, userId);

      expect(result).toEqual({ success: false, reason: 'retry_failed' });
      expect(mockFailedOps.resolve).not.toHaveBeenCalled();
      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({
          orgId,
          actorId: userId,
          action: 'operations_health.retry_failed',
          resourceType: 'failed_operation',
          resourceId: id,
          resourceName: claimedOp.title,
          metadata: expect.objectContaining({
            category: claimedOp.category,
            operation: claimedOp.operation,
            error: expect.stringContaining('Unsupported operation for retry'),
          }),
        }),
      );
    });

    it('should work without userId (actorId should be null)', async () => {
      const claimedOp = {
        id,
        orgId,
        status: 'open',
        retryable: 'yes',
        retryCount: 1,
        operation: 'auto_recovery',
        category: 'system',
        title: 'Auto recovery',
        context: {},
      };

      queryResults = [
        [claimedOp], // update returning claimed operation
      ];

      mockFailedOps.resolve.mockResolvedValueOnce(undefined);
      mockAuditWriter.write.mockResolvedValueOnce(undefined);

      const result = await service.retry(id, orgId);

      expect(result).toEqual({ success: true });
      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: null,
        }),
      );
    });
  });

  describe('executeRetry (via retry)', () => {
    const id = 'op-123';
    const orgId = 'org-456';
    const userId = 'user-789';

    it('should successfully execute set_commit_status operation', async () => {
      const claimedOp = {
        id,
        orgId,
        status: 'open',
        retryable: 'yes',
        retryCount: 1,
        operation: 'set_commit_status',
        category: 'github',
        title: 'Set commit status',
        context: {
          sha: 'abc123',
          repo: 'owner/repo',
          state: 'success',
          context: 'TinyOps/override',
          description: 'Override approved',
        },
      };

      queryResults = [[claimedOp]];
      mockIntegrations.executeAction.mockResolvedValueOnce(undefined);
      mockFailedOps.resolve.mockResolvedValueOnce(undefined);
      mockAuditWriter.write.mockResolvedValueOnce(undefined);

      const result = await service.retry(id, orgId, userId);

      expect(result).toEqual({ success: true });
      expect(mockIntegrations.executeAction).toHaveBeenCalledWith(
        orgId,
        'github',
        'set_commit_status',
        {
          sha: 'abc123',
          state: 'success',
          context: 'TinyOps/override',
          description: 'Override approved',
        },
        { repo: 'owner/repo' },
      );
    });

    it('should fail set_commit_status when missing sha', async () => {
      const claimedOp = {
        id,
        orgId,
        status: 'open',
        retryable: 'yes',
        retryCount: 1,
        operation: 'set_commit_status',
        category: 'github',
        title: 'Set commit status',
        context: {
          repo: 'owner/repo',
        },
      };

      queryResults = [[claimedOp]];
      mockAuditWriter.write.mockResolvedValueOnce(undefined);

      const result = await service.retry(id, orgId, userId);

      expect(result).toEqual({ success: false, reason: 'retry_failed' });
      expect(mockIntegrations.executeAction).not.toHaveBeenCalled();
    });

    it('should fail set_commit_status when missing repo', async () => {
      const claimedOp = {
        id,
        orgId,
        status: 'open',
        retryable: 'yes',
        retryCount: 1,
        operation: 'set_commit_status',
        category: 'github',
        title: 'Set commit status',
        context: {
          sha: 'abc123',
        },
      };

      queryResults = [[claimedOp]];
      mockAuditWriter.write.mockResolvedValueOnce(undefined);

      const result = await service.retry(id, orgId, userId);

      expect(result).toEqual({ success: false, reason: 'retry_failed' });
      expect(mockIntegrations.executeAction).not.toHaveBeenCalled();
    });

    it('should successfully execute pr_comment operation', async () => {
      const claimedOp = {
        id,
        orgId,
        status: 'open',
        retryable: 'yes',
        retryCount: 1,
        operation: 'pr_comment',
        category: 'github',
        title: 'PR comment',
        context: {
          body: 'This is a comment',
          repo: 'owner/repo',
          prNumber: 42,
        },
      };

      queryResults = [[claimedOp]];
      mockIntegrations.executeAction.mockResolvedValueOnce(undefined);
      mockFailedOps.resolve.mockResolvedValueOnce(undefined);
      mockAuditWriter.write.mockResolvedValueOnce(undefined);

      const result = await service.retry(id, orgId, userId);

      expect(result).toEqual({ success: true });
      expect(mockIntegrations.executeAction).toHaveBeenCalledWith(
        orgId,
        'github',
        'pr_comment',
        {
          body: 'This is a comment',
          number: 42,
        },
        { repo: 'owner/repo' },
      );
    });

    it('should fail pr_comment when missing body', async () => {
      const claimedOp = {
        id,
        orgId,
        status: 'open',
        retryable: 'yes',
        retryCount: 1,
        operation: 'pr_comment',
        category: 'github',
        title: 'PR comment',
        context: {
          repo: 'owner/repo',
          prNumber: 42,
        },
      };

      queryResults = [[claimedOp]];
      mockAuditWriter.write.mockResolvedValueOnce(undefined);

      const result = await service.retry(id, orgId, userId);

      expect(result).toEqual({ success: false, reason: 'retry_failed' });
      expect(mockIntegrations.executeAction).not.toHaveBeenCalled();
    });

    it('should fail pr_comment when missing repo', async () => {
      const claimedOp = {
        id,
        orgId,
        status: 'open',
        retryable: 'yes',
        retryCount: 1,
        operation: 'pr_comment',
        category: 'github',
        title: 'PR comment',
        context: {
          body: 'This is a comment',
          prNumber: 42,
        },
      };

      queryResults = [[claimedOp]];
      mockAuditWriter.write.mockResolvedValueOnce(undefined);

      const result = await service.retry(id, orgId, userId);

      expect(result).toEqual({ success: false, reason: 'retry_failed' });
      expect(mockIntegrations.executeAction).not.toHaveBeenCalled();
    });

    it('should fail pr_comment when missing prNumber', async () => {
      const claimedOp = {
        id,
        orgId,
        status: 'open',
        retryable: 'yes',
        retryCount: 1,
        operation: 'pr_comment',
        category: 'github',
        title: 'PR comment',
        context: {
          body: 'This is a comment',
          repo: 'owner/repo',
        },
      };

      queryResults = [[claimedOp]];
      mockAuditWriter.write.mockResolvedValueOnce(undefined);

      const result = await service.retry(id, orgId, userId);

      expect(result).toEqual({ success: false, reason: 'retry_failed' });
      expect(mockIntegrations.executeAction).not.toHaveBeenCalled();
    });

    it('should successfully execute send_alert_email operation', async () => {
      const mockSendTemplateEmail = vi.fn().mockResolvedValueOnce(undefined);
      vi.doMock('@tinyops/email', () => ({
        sendTemplateEmail: mockSendTemplateEmail,
      }));

      const claimedOp = {
        id,
        orgId,
        status: 'open',
        retryable: 'yes',
        retryCount: 1,
        operation: 'send_alert_email',
        category: 'email',
        title: 'Send alert email',
        context: {
          recipientEmail: 'test@example.com',
          subject: 'Alert Subject',
          emailData: { alertType: 'warning' },
        },
      };

      queryResults = [[claimedOp]];
      mockFailedOps.resolve.mockResolvedValueOnce(undefined);
      mockAuditWriter.write.mockResolvedValueOnce(undefined);

      const result = await service.retry(id, orgId, userId);

      expect(result).toEqual({ success: true });
    });

    it('should fail send_alert_email when missing recipientEmail', async () => {
      const claimedOp = {
        id,
        orgId,
        status: 'open',
        retryable: 'yes',
        retryCount: 1,
        operation: 'send_alert_email',
        category: 'email',
        title: 'Send alert email',
        context: {
          subject: 'Alert Subject',
        },
      };

      queryResults = [[claimedOp]];
      mockAuditWriter.write.mockResolvedValueOnce(undefined);

      const result = await service.retry(id, orgId, userId);

      expect(result).toEqual({ success: false, reason: 'retry_failed' });
    });

    it('should fail send_alert_email when missing subject', async () => {
      const claimedOp = {
        id,
        orgId,
        status: 'open',
        retryable: 'yes',
        retryCount: 1,
        operation: 'send_alert_email',
        category: 'email',
        title: 'Send alert email',
        context: {
          recipientEmail: 'test@example.com',
        },
      };

      queryResults = [[claimedOp]];
      mockAuditWriter.write.mockResolvedValueOnce(undefined);

      const result = await service.retry(id, orgId, userId);

      expect(result).toEqual({ success: false, reason: 'retry_failed' });
    });

    it('should handle send_alert_email without emailData', async () => {
      const mockSendTemplateEmail = vi.fn().mockResolvedValueOnce(undefined);
      vi.doMock('@tinyops/email', () => ({
        sendTemplateEmail: mockSendTemplateEmail,
      }));

      const claimedOp = {
        id,
        orgId,
        status: 'open',
        retryable: 'yes',
        retryCount: 1,
        operation: 'send_alert_email',
        category: 'email',
        title: 'Send alert email',
        context: {
          recipientEmail: 'test@example.com',
          subject: 'Alert Subject',
        },
      };

      queryResults = [[claimedOp]];
      mockFailedOps.resolve.mockResolvedValueOnce(undefined);
      mockAuditWriter.write.mockResolvedValueOnce(undefined);

      const result = await service.retry(id, orgId, userId);

      expect(result).toEqual({ success: true });
    });

    it('should successfully handle limit_reached operation (no-op)', async () => {
      const claimedOp = {
        id,
        orgId,
        status: 'open',
        retryable: 'yes',
        retryCount: 1,
        operation: 'limit_reached',
        category: 'policy_enforcement',
        title: 'Limit reached',
        context: {},
      };

      queryResults = [[claimedOp]];
      mockFailedOps.resolve.mockResolvedValueOnce(undefined);
      mockAuditWriter.write.mockResolvedValueOnce(undefined);

      const result = await service.retry(id, orgId, userId);

      expect(result).toEqual({ success: true });
      expect(mockIntegrations.executeAction).not.toHaveBeenCalled();
    });

    it('should successfully handle auto_recovery operation (no-op)', async () => {
      const claimedOp = {
        id,
        orgId,
        status: 'open',
        retryable: 'yes',
        retryCount: 1,
        operation: 'auto_recovery',
        category: 'system',
        title: 'Auto recovery',
        context: {},
      };

      queryResults = [[claimedOp]];
      mockFailedOps.resolve.mockResolvedValueOnce(undefined);
      mockAuditWriter.write.mockResolvedValueOnce(undefined);

      const result = await service.retry(id, orgId, userId);

      expect(result).toEqual({ success: true });
      expect(mockIntegrations.executeAction).not.toHaveBeenCalled();
    });

    it('should fail for unsupported operation type', async () => {
      const claimedOp = {
        id,
        orgId,
        status: 'open',
        retryable: 'yes',
        retryCount: 1,
        operation: 'unknown_operation',
        category: 'unknown',
        title: 'Unknown operation',
        context: {},
      };

      queryResults = [[claimedOp]];
      mockAuditWriter.write.mockResolvedValueOnce(undefined);

      const result = await service.retry(id, orgId, userId);

      expect(result).toEqual({ success: false, reason: 'retry_failed' });
      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'operations_health.retry_failed',
          metadata: expect.objectContaining({
            error: expect.stringContaining('Unsupported operation for retry: unknown_operation'),
          }),
        }),
      );
    });

    it('should use default values for set_commit_status when optional fields are missing', async () => {
      const claimedOp = {
        id,
        orgId,
        status: 'open',
        retryable: 'yes',
        retryCount: 1,
        operation: 'set_commit_status',
        category: 'github',
        title: 'Set commit status',
        context: {
          sha: 'abc123',
          repo: 'owner/repo',
        },
      };

      queryResults = [[claimedOp]];
      mockIntegrations.executeAction.mockResolvedValueOnce(undefined);
      mockFailedOps.resolve.mockResolvedValueOnce(undefined);
      mockAuditWriter.write.mockResolvedValueOnce(undefined);

      const result = await service.retry(id, orgId, userId);

      expect(result).toEqual({ success: true });
      expect(mockIntegrations.executeAction).toHaveBeenCalledWith(
        orgId,
        'github',
        'set_commit_status',
        {
          sha: 'abc123',
          state: 'success',
          context: 'TinyOps/override',
          description: 'Override approved',
        },
        { repo: 'owner/repo' },
      );
    });
  });
});
