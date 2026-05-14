import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AccountService } from './account.service';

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
  return {
    getDb: () => db,
    users: {},
    organizations: {},
    orgMembers: {},
    deletionRequests: {},
    auditEvents: {},
  };
});

vi.mock('drizzle-orm', () => ({
  eq: (...a: unknown[]) => a,
  and: (...a: unknown[]) => a,
  count: () => ({}),
  desc: () => ({}),
  inArray: (...a: unknown[]) => a,
  sql: Object.assign((s: TemplateStringsArray) => ({ strings: s }), { raw: (v: string) => v }),
  lt: (...a: unknown[]) => a,
  gte: (...a: unknown[]) => a,
  or: (...a: unknown[]) => a,
}));

vi.mock('../../common/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('../../common/app-config', () => ({
  appConfig: { frontendUrl: 'https://app.tinyops.cc' },
}));

describe('AccountService', () => {
  let service: AccountService;
  let mockEmailQueue: { queueEmail: ReturnType<typeof vi.fn> };
  let mockAuditWriter: { write: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.clearAllMocks();
    queryIndex = 0;
    queryResults = [];
    mockEmailQueue = { queueEmail: vi.fn().mockResolvedValue(undefined) };
    mockAuditWriter = { write: vi.fn().mockResolvedValue(undefined) };
    const mockEventEmitter = { emit: vi.fn() };
    service = new AccountService(mockEmailQueue as never, mockAuditWriter as never, mockEventEmitter as never);
  });

  describe('canDeleteAccount()', () => {
    it('returns canDelete:true when user owns no organizations', async () => {
      queryResults = [[]];
      const result = await service.canDeleteAccount('user-1');
      expect(result.canDelete).toBe(true);
      expect(result.blockingOrgs).toEqual([]);
    });

    it('returns blocking orgs with member stats when user owns orgs', async () => {
      queryResults = [
        [{ id: 'org-1', name: 'My Org', createdAt: new Date('2026-01-01') }],
        [{ orgId: 'org-1', totalCount: 3, adminCount: 1 }],
      ];
      const result = await service.canDeleteAccount('user-1');
      expect(result.canDelete).toBe(false);
      expect(result.blockingOrgs).toHaveLength(1);
      expect(result.blockingOrgs[0].name).toBe('My Org');
      expect(result.blockingOrgs[0].memberCount).toBe(3);
      expect(result.blockingOrgs[0].hasAdmins).toBe(true);
    });
  });

  describe('getAccountDeletionStatus()', () => {
    it('returns isPendingDeletion:true for pending_deletion status', async () => {
      queryResults = [
        [{ deletionStatus: 'pending_deletion', deletionRequestedAt: new Date('2026-05-01'), deletionScheduledFor: new Date('2026-06-01') }],
        [],
      ];
      const result = await service.getAccountDeletionStatus('user-1');
      expect(result.isPendingDeletion).toBe(true);
      expect(result.scheduledAt).toBe('2026-05-01T00:00:00.000Z');
      expect(result.deletesAt).toBe('2026-06-01T00:00:00.000Z');
    });

    it('returns canDelete:false with blocking org details', async () => {
      queryResults = [
        [{ deletionStatus: 'active', deletionRequestedAt: null, deletionScheduledFor: null }],
        [{ id: 'org-1', name: 'Team', createdAt: new Date('2026-01-01') }],
        [{ orgId: 'org-1', totalCount: 5, adminCount: 0 }],
      ];
      const result = await service.getAccountDeletionStatus('user-1');
      expect(result.canDelete).toBe(false);
      expect(result.blockingOrgs[0].hasAdmins).toBe(false);
    });
  });

  describe('requestAccountDeletion()', () => {
    it('throws CONFLICT when user owns orgs without transfer', async () => {
      queryResults = [
        [{ id: 'org-1', name: 'Org', createdAt: new Date() }],
        [{ orgId: 'org-1', totalCount: 2, adminCount: 0 }],
      ];
      await expect(service.requestAccountDeletion('user-1')).rejects.toMatchObject({
        code: 'CONFLICT',
      });
    });

    it('throws NOT_FOUND for missing user', async () => {
      queryResults = [[], []];
      await expect(service.requestAccountDeletion('user-1')).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });

    it('throws CONFLICT when already pending deletion', async () => {
      queryResults = [
        [],
        [{ email: 'test@example.com', deletionStatus: 'pending_deletion' }],
      ];
      await expect(service.requestAccountDeletion('user-1')).rejects.toMatchObject({
        code: 'CONFLICT',
      });
    });

    it('queues confirmation email with correct template', async () => {
      queryResults = [
        [],
        [{ email: 'test@example.com', deletionStatus: 'active' }],
        [],
        [{ orgId: 'org-1' }],
        [],
      ];
      await service.requestAccountDeletion('user-1');
      expect(mockEmailQueue.queueEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'test@example.com',
          templateId: 'account-deletion-confirm',
        }),
      );
    });

    it('writes audit event', async () => {
      queryResults = [
        [],
        [{ email: 'test@example.com', deletionStatus: 'active' }],
        [],
        [{ orgId: 'org-1' }],
        [],
      ];
      await service.requestAccountDeletion('user-1', { slug: 'not-using-anymore' });
      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'account.deletion_requested',
          actorId: 'user-1',
        }),
      );
    });

    it('returns user email on success', async () => {
      queryResults = [
        [],
        [{ email: 'test@example.com', deletionStatus: 'active' }],
        [],
        [{ orgId: 'org-1' }],
        [],
      ];
      const result = await service.requestAccountDeletion('user-1');
      expect(result.email).toBe('test@example.com');
    });
  });

  describe('confirmAccountDeletion()', () => {
    it('throws VALIDATION_FAILED for invalid token', async () => {
      queryResults = [[]];
      await expect(service.confirmAccountDeletion('invalid-token')).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
      });
    });

    it('throws VALIDATION_FAILED for expired token', async () => {
      queryResults = [[{
        id: 'user-1',
        email: 'test@example.com',
        deletionConfirmToken: 'hashed',
        deletionConfirmTokenExpiresAt: new Date('2020-01-01'),
        deletionStatus: 'active',
      }]];
      await expect(service.confirmAccountDeletion('some-token')).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
      });
    });

    it('throws CONFLICT if already pending deletion', async () => {
      queryResults = [[{
        id: 'user-1',
        email: 'test@example.com',
        deletionConfirmToken: 'hashed',
        deletionConfirmTokenExpiresAt: new Date('2030-01-01'),
        deletionStatus: 'pending_deletion',
      }]];
      await expect(service.confirmAccountDeletion('some-token')).rejects.toMatchObject({
        code: 'CONFLICT',
      });
    });

    it('returns deletesAt ISO string on success', async () => {
      queryResults = [
        [{
          id: 'user-1',
          email: 'test@example.com',
          deletionConfirmToken: 'hashed',
          deletionConfirmTokenExpiresAt: new Date('2030-01-01'),
          deletionStatus: 'active',
        }],
        [],
        [],
        [{ orgId: 'org-1' }],
        [],
      ];
      const result = await service.confirmAccountDeletion('some-token');
      expect(result.deletesAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('writes audit event on confirm', async () => {
      queryResults = [
        [{
          id: 'user-1',
          email: 'test@example.com',
          deletionConfirmToken: 'hashed',
          deletionConfirmTokenExpiresAt: new Date('2030-01-01'),
          deletionStatus: 'active',
        }],
        [],
        [],
        [{ orgId: 'org-1' }],
        [],
      ];
      await service.confirmAccountDeletion('some-token');
      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'account.deletion_confirmed' }),
      );
    });
  });

  describe('cancelAccountDeletion()', () => {
    it('throws NOT_FOUND for missing user', async () => {
      queryResults = [[]];
      await expect(service.cancelAccountDeletion('user-1')).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });

    it('throws CONFLICT when not pending deletion', async () => {
      queryResults = [[{ deletionStatus: 'active', email: 'test@example.com' }]];
      await expect(service.cancelAccountDeletion('user-1')).rejects.toMatchObject({
        code: 'CONFLICT',
      });
    });

    it('resets deletion status to active and writes audit event', async () => {
      queryResults = [
        [{ deletionStatus: 'pending_deletion', email: 'test@example.com' }],
        [],
        [],
        [{ orgId: 'org-1' }],
        [],
      ];
      await service.cancelAccountDeletion('user-1');
      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'account.deletion_cancelled' }),
      );
    });
  });

  describe('resendDeletionEmail()', () => {
    it('throws VALIDATION_FAILED when no pending deletion', async () => {
      queryResults = [[{ email: 'test@example.com', deletionStatus: 'active', deletionConfirmToken: null, deletionConfirmTokenExpiresAt: null }]];
      await expect(service.resendDeletionEmail('user-1')).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
      });
    });

    it('throws VALIDATION_FAILED when no active token', async () => {
      queryResults = [[{
        email: 'test@example.com',
        name: 'Test',
        deletionStatus: 'pending_deletion',
        deletionConfirmToken: null,
        deletionConfirmTokenExpiresAt: null,
      }]];
      await expect(service.resendDeletionEmail('user-1')).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
      });
    });

    it('queues new confirmation email', async () => {
      queryResults = [
        [{
          email: 'test@example.com',
          name: 'Test',
          deletionStatus: 'pending_deletion',
          deletionConfirmToken: 'hashed',
          deletionConfirmTokenExpiresAt: new Date('2030-01-01'),
        }],
        [],
      ];
      const result = await service.resendDeletionEmail('user-1');
      expect(mockEmailQueue.queueEmail).toHaveBeenCalled();
      expect(result.sentAt).toBeDefined();
      expect(result.expiresAt).toBeDefined();
    });
  });

  describe('getSecurityEvents()', () => {
    it('returns events with hasMore when results exceed limit', async () => {
      const events = Array.from({ length: 11 }, (_, i) => ({
        id: `event-${i}`,
        action: 'auth.login',
        resourceType: 'account',
        resourceId: 'user-1',
        metadata: null,
        createdAt: new Date('2026-05-01'),
      }));
      queryResults = [events];
      const result = await service.getSecurityEvents('user-1', 'org-1', { limit: 10 });
      expect(result.hasMore).toBe(true);
      expect(result.events).toHaveLength(10);
    });

    it('returns hasMore:false when results are within limit', async () => {
      queryResults = [[{
        id: 'event-1',
        action: 'auth.login',
        resourceType: 'account',
        resourceId: 'user-1',
        metadata: null,
        createdAt: new Date('2026-05-01'),
      }]];
      const result = await service.getSecurityEvents('user-1', 'org-1', { limit: 10 });
      expect(result.hasMore).toBe(false);
      expect(result.events).toHaveLength(1);
    });
  });
});
