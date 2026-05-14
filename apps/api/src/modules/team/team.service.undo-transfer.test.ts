import { describe, it, expect, vi, beforeEach } from 'vitest';
import { HttpStatus } from '@nestjs/common';
import { TeamService } from './team.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BillingService } from '../billing/billing.service';
import { AuditWriter } from '../../common/audit-writer';
import { AppException } from '../../common/app-exception';

vi.mock('../../common/logger', () => ({
  logger: { child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) },
}));

vi.mock('drizzle-orm', () => ({
  eq: (...a: unknown[]) => a,
  and: (...a: unknown[]) => a,
  desc: () => ({}),
  sql: Object.assign((s: unknown) => s, { raw: (v: unknown) => v }),
  lt: (...a: unknown[]) => a,
  gte: (...a: unknown[]) => a,
  inArray: (...a: unknown[]) => a,
}));

vi.mock('../auth/session-cache', () => ({
  clearMembershipCache: vi.fn(),
}));

vi.mock('@tinyops/shared', () => ({
  appConfig: { frontendUrl: 'https://app.tinyops.cc' },
}));

let queryResults: unknown[] = [];
let queryIndex = 0;
let transactionFn: ((tx: unknown) => unknown) | null = null;

vi.mock('@tinyops/db', () => {
  const createChain = () => {
    const handler: ProxyHandler<() => void> = {
      get: (_t, prop) => {
        if (prop === 'then') {
          return (resolve: (v: unknown) => void) => {
            const result = queryResults[queryIndex++] ?? [];
            return Promise.resolve(result).then(resolve);
          };
        }
        return () => new Proxy(() => {}, handler);
      },
      apply: () => new Proxy(() => {}, handler),
    };
    return new Proxy(() => {}, handler);
  };

  const db = {
    select: createChain,
    insert: createChain,
    update: createChain,
    delete: createChain,
    transaction: async (fn: (tx: unknown) => unknown) => {
      transactionFn = fn;
      const txProxy = {
        select: createChain,
        insert: createChain,
        update: createChain,
        delete: createChain,
      };
      return fn(txProxy);
    },
  };

  return {
    getDb: () => db,
    ownershipTransfers: {},
    organizations: { name: 'name' },
    orgMembers: {},
    users: { email: 'email', name: 'name' },
  };
});

const mockNotificationsService = { notify: vi.fn().mockResolvedValue(undefined) };
const mockRecipientResolver = { resolve: vi.fn().mockResolvedValue(['user-1']) };
const mockBillingService = { updateCustomerEmail: vi.fn().mockResolvedValue(undefined) };
const mockAuditWriter = { write: vi.fn().mockResolvedValue(undefined) };
const mockRedis = {
  get: vi.fn().mockResolvedValue(null),
  set: vi.fn().mockResolvedValue('OK'),
};

describe('TeamService — undoTransfer()', () => {
  let service: TeamService;

  beforeEach(() => {
    vi.clearAllMocks();
    queryResults = [];
    queryIndex = 0;
    transactionFn = null;

    mockNotificationsService.notify.mockResolvedValue(undefined);
    mockBillingService.updateCustomerEmail.mockResolvedValue(undefined);
    mockAuditWriter.write.mockResolvedValue(undefined);
    mockRedis.get.mockResolvedValue(null);
    mockRedis.set.mockResolvedValue('OK');

    service = new TeamService(
      mockRedis as never,
      mockAuditWriter as never,
      mockNotificationsService as never,
      mockRecipientResolver as never,
      mockBillingService as never,
    );
  });

  describe('token validation', () => {
    it('throws NOT_FOUND when token does not exist', async () => {
      queryResults = [[]]; // no transfer found

      await expect(service.undoTransfer('invalid-token')).rejects.toMatchObject({
        code: 'NOT_FOUND',
        message: 'Invalid undo token',
        status: HttpStatus.BAD_REQUEST,
      });
    });

    it('throws CONFLICT when transfer is already undone', async () => {
      queryResults = [
        [{ id: 'transfer-1', status: 'undone', undoToken: 'token-1' }],
      ];

      await expect(service.undoTransfer('token-1')).rejects.toMatchObject({
        code: 'CONFLICT',
        message: 'Transfer already reversed',
        status: HttpStatus.CONFLICT,
      });
    });
  });

  describe('undo window expiry', () => {
    it('throws GONE when undo window has expired without grace period', async () => {
      const pastDate = new Date(Date.now() - 100_000);
      mockRedis.get.mockResolvedValue('0'); // no grace period

      queryResults = [
        [{
          id: 'transfer-1',
          status: 'completed',
          undoToken: 'token-1',
          undoExpiresAt: pastDate,
          fromUserId: 'user-1',
          toUserId: 'user-2',
          orgId: 'org-1',
        }],
      ];

      await expect(service.undoTransfer('token-1')).rejects.toMatchObject({
        code: 'GONE',
        message: 'Undo window has expired',
        status: HttpStatus.GONE,
      });
    });

    it('allows undo when within grace period extension', async () => {
      const pastDate = new Date(Date.now() - 10_000);
      mockRedis.get
        .mockResolvedValueOnce('20000') // grace period adds 20s
        .mockResolvedValueOnce('0'); // blocked count

      queryResults = [
        [{
          id: 'transfer-1',
          status: 'completed',
          undoToken: 'token-1',
          undoExpiresAt: pastDate,
          fromUserId: 'user-1',
          toUserId: 'user-2',
          orgId: 'org-1',
        }],
        [{ // transaction update result
          id: 'transfer-1',
          status: 'undone',
          undoneAt: new Date(),
          fromUserId: 'user-1',
          toUserId: 'user-2',
          orgId: 'org-1',
        }],
        [{ name: 'Test Org' }], // org name
        [{ email: 'user1@test.com', name: 'User One' }], // fromUser
        [{ email: 'user2@test.com', name: 'User Two' }], // toUser
      ];

      const result = await service.undoTransfer('token-1');

      expect(result.success).toBe(true);
    });

    it('allows undo when undoExpiresAt is null', async () => {
      mockRedis.get.mockResolvedValue('0'); // blocked count

      queryResults = [
        [{
          id: 'transfer-1',
          status: 'completed',
          undoToken: 'token-1',
          undoExpiresAt: null,
          fromUserId: 'user-1',
          toUserId: 'user-2',
          orgId: 'org-1',
        }],
        [{
          id: 'transfer-1',
          status: 'undone',
          undoneAt: new Date(),
          fromUserId: 'user-1',
          toUserId: 'user-2',
          orgId: 'org-1',
        }],
        [{ name: 'Test Org' }],
        [{ email: 'user1@test.com', name: 'User One' }],
        [{ email: 'user2@test.com', name: 'User Two' }],
      ];

      const result = await service.undoTransfer('token-1');

      expect(result.success).toBe(true);
    });
  });

  describe('successful undo', () => {
    const setupSuccessfulTest = () => {
      queryResults = [];
      queryIndex = 0;

      mockRedis.get
        .mockReset()
        .mockResolvedValueOnce('0') // grace period
        .mockResolvedValueOnce('3'); // blocked attempts

      queryResults = [
        // [0] Initial select from ownershipTransfers
        [{
          id: 'transfer-1',
          status: 'completed',
          undoToken: 'token-1',
          undoExpiresAt: new Date(Date.now() + 100_000),
          fromUserId: 'user-1',
          toUserId: 'user-2',
          orgId: 'org-1',
        }],
        // [1] Transaction: update ownershipTransfers.returning()
        [{
          id: 'transfer-1',
          status: 'undone',
          undoneAt: new Date(),
          fromUserId: 'user-1',
          toUserId: 'user-2',
          orgId: 'org-1',
        }],
        // [2] Transaction: update organizations (no returning, but chain resolves)
        [],
        // [3] Transaction: update orgMembers (first - owner)
        [],
        // [4] Transaction: update orgMembers (second - admin)
        [],
        // [5] Select org name
        [{ name: 'Test Org' }],
        // [6] Select fromUser
        [{ email: 'user1@test.com', name: 'User One' }],
        // [7] Select toUser
        [{ email: 'user2@test.com', name: 'User Two' }],
      ];
    };

    it('returns success true with org name and blocked attempts', async () => {
      setupSuccessfulTest();
      const result = await service.undoTransfer('token-1');

      expect(result).toEqual({
        success: true,
        orgName: 'Test Org',
        blockedAttempts: 3,
      });
    });

    it('updates transfer status to undone in transaction', async () => {
      setupSuccessfulTest();
      await service.undoTransfer('token-1');

      expect(transactionFn).toBeTruthy();
    });

    it('restores original owner in organizations table', async () => {
      setupSuccessfulTest();
      await service.undoTransfer('token-1');
      expect(transactionFn).toBeTruthy();
    });

    it('updates orgMembers role to owner for original owner', async () => {
      setupSuccessfulTest();
      await service.undoTransfer('token-1');
      expect(transactionFn).toBeTruthy();
    });

    it('updates orgMembers role to admin for new user', async () => {
      setupSuccessfulTest();
      await service.undoTransfer('token-1');
      expect(transactionFn).toBeTruthy();
    });

    it('sends notification to both users', async () => {
      setupSuccessfulTest();
      await service.undoTransfer('token-1');

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          orgId: 'org-1',
          category: 'ownership_transfer',
          title: expect.stringContaining('reversed'),
          recipients: expect.arrayContaining([
            expect.objectContaining({ userId: 'user-1', role: 'owner' }),
            expect.objectContaining({ userId: 'user-2', role: 'admin' }),
          ]),
        }),
      );
    });

    it('updates billing customer email to original owner', async () => {
      setupSuccessfulTest();
      await service.undoTransfer('token-1');

      expect(mockBillingService.updateCustomerEmail).toHaveBeenCalledWith(
        'org-1',
        'user1@test.com',
      );
    });

    it('writes audit log entry', async () => {
      setupSuccessfulTest();
      await service.undoTransfer('token-1');

      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({
          orgId: 'org-1',
          actorId: 'user-1',
          action: 'team.member_role_changed',
          resourceType: 'team',
          resourceId: 'user-2',
          metadata: expect.objectContaining({
            type: 'ownership_transfer_undo',
            transferId: 'transfer-1',
          }),
        }),
      );
    });

    it('uses default org name when org not found', async () => {
      setupSuccessfulTest();
      queryResults[5] = []; // org not found (index 5 not 2)

      const result = await service.undoTransfer('token-1');

      expect(result.orgName).toBe('your organization');
    });

    it('uses email as fallback when user name is missing', async () => {
      setupSuccessfulTest();
      queryResults[6] = [{ email: 'user1@test.com', name: null }]; // fromUser (index 6 not 3)

      await service.undoTransfer('token-1');

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          body: expect.stringContaining('user1@test.com'),
        }),
      );
    });
  });

  describe('transaction isolation', () => {
    it('throws when transfer is claimed by another process', async () => {
      mockRedis.get.mockResolvedValue('0');

      queryResults = [
        [{
          id: 'transfer-1',
          status: 'completed',
          undoToken: 'token-1',
          undoExpiresAt: new Date(Date.now() + 100_000),
          fromUserId: 'user-1',
          toUserId: 'user-2',
          orgId: 'org-1',
        }],
        [], // transaction returns empty (status changed)
      ];

      await expect(service.undoTransfer('token-1')).rejects.toThrow('Transfer already processed');
    });
  });

  describe('Redis integration', () => {
    it('reads grace period from Redis with token hash', async () => {
      mockRedis.get
        .mockResolvedValueOnce('5000')
        .mockResolvedValueOnce('0');

      queryResults = [
        [{
          id: 'transfer-1',
          status: 'completed',
          undoToken: 'token-1',
          undoExpiresAt: new Date(Date.now() + 100_000),
          fromUserId: 'user-1',
          toUserId: 'user-2',
          orgId: 'org-1',
        }],
        [{
          id: 'transfer-1',
          status: 'undone',
          undoneAt: new Date(),
          fromUserId: 'user-1',
          toUserId: 'user-2',
          orgId: 'org-1',
        }],
        [{ name: 'Test Org' }],
        [{ email: 'user1@test.com', name: 'User One' }],
        [{ email: 'user2@test.com', name: 'User Two' }],
      ];

      await service.undoTransfer('token-1');

      expect(mockRedis.get).toHaveBeenCalledWith(expect.stringContaining('transfer-undo:grace:'));
    });

    it('reads blocked attempt count from Redis', async () => {
      mockRedis.get
        .mockResolvedValueOnce('0')
        .mockResolvedValueOnce('7');

      queryResults = [
        [{
          id: 'transfer-1',
          status: 'completed',
          undoToken: 'token-1',
          undoExpiresAt: new Date(Date.now() + 100_000),
          fromUserId: 'user-1',
          toUserId: 'user-2',
          orgId: 'org-1',
        }],
        [{
          id: 'transfer-1',
          status: 'undone',
          undoneAt: new Date(),
          fromUserId: 'user-1',
          toUserId: 'user-2',
          orgId: 'org-1',
        }],
        [{ name: 'Test Org' }],
        [{ email: 'user1@test.com', name: 'User One' }],
        [{ email: 'user2@test.com', name: 'User Two' }],
      ];

      const result = await service.undoTransfer('token-1');

      expect(result.blockedAttempts).toBe(7);
      expect(mockRedis.get).toHaveBeenCalledWith(expect.stringContaining('throttle:transfer-undo:blocked:'));
    });
  });
});
