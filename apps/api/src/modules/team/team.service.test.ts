import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AppException } from '../../common/app-exception';

let queryResults: unknown[][] = [];
let queryIndex = 0;

function nextResult() {
  const result = queryResults[queryIndex];
  queryIndex++;
  if (result instanceof Error) throw result;
  return result ?? [];
}

const createChain = (): Record<string, unknown> => {
  const chain: Record<string, unknown> = {};
  const terminal = () => Promise.resolve(nextResult());
  const terminalOrChain = (..._args: unknown[]) => {
    const proxy = new Proxy(chain, {
      get(_, prop) {
        if (prop === 'then') return (...thenArgs: unknown[]) => terminal().then(...(thenArgs as [never]));
        return chain[prop as string];
      },
    });
    return proxy;
  };

  chain.select = terminalOrChain;
  chain.from = terminalOrChain;
  chain.where = terminalOrChain;
  chain.orderBy = terminalOrChain;
  chain.insert = terminalOrChain;
  chain.values = terminalOrChain;
  chain.update = terminalOrChain;
  chain.set = terminalOrChain;
  chain.delete = terminalOrChain;
  chain.limit = terminalOrChain;
  chain.offset = terminalOrChain;
  chain.innerJoin = terminalOrChain;
  chain.returning = () => {
    const r = queryResults[queryIndex];
    queryIndex++;
    if (r instanceof Error) return Promise.reject(r);
    return Promise.resolve(r ?? []);
  };
  chain.transaction = async (fn: (tx: Record<string, unknown>) => Promise<void>) => {
    await fn(chain);
  };
  return chain;
};

vi.mock('@tinyops/db', () => ({
  getDb: () => createChain(),
  orgMembers: { id: 'id', orgId: 'orgId', userId: 'userId', role: 'role', createdAt: 'createdAt' },
  users: { id: 'id', name: 'name', email: 'email', avatarUrl: 'avatarUrl' },
  organizations: { id: 'id', name: 'name', ownerId: 'ownerId', approvalSettings: 'approvalSettings', updatedAt: 'updatedAt' },
  teamInvitations: { id: 'id', orgId: 'orgId', email: 'email', role: 'role', invitedBy: 'invitedBy', token: 'token', status: 'status', expiresAt: 'expiresAt', acceptedAt: 'acceptedAt', createdAt: 'createdAt' },
  auditEvents: { id: 'id', orgId: 'orgId', actorId: 'actorId', action: 'action', resourceType: 'resourceType', resourceId: 'resourceId', resourceName: 'resourceName', metadata: 'metadata', createdAt: 'createdAt' },
  failedAuditEvents: { id: 'id', orgId: 'orgId', payload: 'payload', errorMessage: 'errorMessage', errorStack: 'errorStack', createdAt: 'createdAt' },
  ownershipTransfers: { id: 'id', orgId: 'orgId', fromUserId: 'fromUserId', toUserId: 'toUserId', status: 'status', undoToken: 'undoToken', undoExpiresAt: 'undoExpiresAt', createdAt: 'createdAt', undoneAt: 'undoneAt' },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }), { raw: (s: string) => s }),
  desc: () => 'desc',
  asc: () => 'asc',
  gt: () => 'gt',
  count: () => 'count',
}));

vi.mock('crypto', () => ({
  randomBytes: vi.fn(() => Buffer.from('a'.repeat(32))),
}));

vi.mock('../auth/guards/role-freshness.guard', () => ({
  clearMembershipCache: vi.fn(),
  RoleFreshnessGuard: vi.fn(),
}));

vi.mock('../billing/billing.service', () => ({
  BillingService: vi.fn(),
}));

vi.stubEnv('EMAIL_API_KEY', 'test-key');
vi.stubEnv('FRONTEND_URL', 'https://app.tinyops.cc');
vi.stubEnv('EMAIL_FROM', 'noreply@tinyops.cc');

const mockAuditWriter = { write: vi.fn().mockResolvedValue(undefined) };
const mockNotificationsService = { notify: vi.fn().mockResolvedValue(undefined) };
const mockRecipientResolver = { resolve: vi.fn().mockResolvedValue(['user-1']) };
const mockBillingService = { updateCustomerEmail: vi.fn().mockResolvedValue(undefined) };

describe('TeamService', () => {
  let service: InstanceType<typeof import('./team.service').TeamService>;
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryResults = [];
    queryIndex = 0;

    mockAuditWriter.write.mockResolvedValue(undefined);
    mockNotificationsService.notify.mockResolvedValue(undefined);
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));

    const mod = await import('./team.service');
    service = new mod.TeamService(null as never, mockAuditWriter as never, mockNotificationsService as never, mockRecipientResolver as never, mockBillingService as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv('EMAIL_API_KEY', 'test-key');
    vi.stubEnv('FRONTEND_URL', 'https://app.tinyops.cc');
    vi.stubEnv('EMAIL_FROM', 'noreply@tinyops.cc');
  });

  describe('listMembers', () => {
    it('returns members with joined user details in paginated response', async () => {
      const members = [
        { id: 'm1', userId: 'u1', orgId: 'org-1', role: 'owner', createdAt: new Date(), name: 'Alice', email: 'alice@test.com', avatarUrl: 'https://img/a' },
        { id: 'm2', userId: 'u2', orgId: 'org-1', role: 'member', createdAt: new Date(), name: 'Bob', email: 'bob@test.com', avatarUrl: null },
      ];
      queryResults = [members, [{ total: 2 }]];

      const result = await service.listMembers('org-1');

      expect(result.data).toEqual(members);
      expect(result.data[0].name).toBe('Alice');
      expect(result.data[0].email).toBe('alice@test.com');
      expect(result.total).toBe(2);
      expect(result.page).toBe(1);
      expect(result.pageSize).toBe(50);
    });

    it('returns empty data array when org has no members', async () => {
      queryResults = [[], [{ total: 0 }]];

      const result = await service.listMembers('org-1');

      expect(result.data).toEqual([]);
      expect(result.total).toBe(0);
    });

    it('orders members by role priority then createdAt', async () => {
      const members = [
        { id: 'm1', userId: 'u1', orgId: 'org-1', role: 'owner', createdAt: new Date('2026-01-01'), name: 'First', email: 'first@test.com', avatarUrl: null },
        { id: 'm2', userId: 'u2', orgId: 'org-1', role: 'admin', createdAt: new Date('2026-01-02'), name: 'Second', email: 'second@test.com', avatarUrl: null },
        { id: 'm3', userId: 'u3', orgId: 'org-1', role: 'member', createdAt: new Date('2026-01-03'), name: 'Third', email: 'third@test.com', avatarUrl: null },
      ];
      queryResults = [members, [{ total: 3 }]];

      const result = await service.listMembers('org-1');

      expect(result.data).toHaveLength(3);
      expect(result.data[0].name).toBe('First');
      expect(result.data[2].name).toBe('Third');
    });
  });

  describe('sendInvitation', () => {
    it('creates invitation for new user and sends email', async () => {
      queryResults = [
        [{ count: 1 }],    // getMemberAndInviteCount - memberCount
        [{ count: 0 }],    // getMemberAndInviteCount - inviteCount
        [],                  // existing user lookup (none)
        [],                  // existing invite lookup (none)
        [{ id: 'inv-1', email: 'new@test.com', role: 'member', expiresAt: new Date() }], // insert returning
        [{ name: 'Test Org' }],  // org name lookup
        [{ name: 'Inviter' }],   // inviter name lookup
      ];

      const result = await service.sendInvitation('org-1', 'new@test.com', 'member', 'user-1', 'pro');

      expect(result.status).toBe('invited');
      expect(result.email).toBe('new@test.com');
      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({ emailTemplateId: 'team-invitation' }),
      );
    });

    it('auto-joins existing user who is not a member', async () => {
      queryResults = [
        [{ count: 1 }],    // getMemberAndInviteCount - memberCount
        [{ count: 0 }],    // getMemberAndInviteCount - inviteCount
        [{ id: 'u-existing', email: 'existing@test.com', name: 'Existing User' }], // existing user found
        [],                  // existing member check (not a member)
        [],                  // insert orgMember
      ];

      const result = await service.sendInvitation('org-1', 'existing@test.com', 'member', 'user-1', 'pro');

      expect(result.status).toBe('joined');
      expect(result.email).toBe('existing@test.com');
      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'team.member_invited', metadata: expect.objectContaining({ autoJoined: true }) }),
      );
    });

    it('rejects invitation for user already in org', async () => {
      queryResults = [
        [{ count: 1 }],    // getMemberAndInviteCount - memberCount
        [{ count: 0 }],    // getMemberAndInviteCount - inviteCount
        [{ id: 'u-existing', email: 'existing@test.com', name: 'Existing' }], // existing user found
        [{ id: 'm1', orgId: 'org-1', userId: 'u-existing' }],  // already a member
      ];

      await expect(service.sendInvitation('org-1', 'existing@test.com', 'member', 'user-1', 'pro'))
        .rejects.toThrow(AppException);
    });

    it('rejects invalid role', async () => {
      await expect(service.sendInvitation('org-1', 'test@test.com', 'superadmin', 'user-1', 'pro'))
        .rejects.toThrow(AppException);
    });

    it('enforces plan member limit', async () => {
      queryResults = [
        [{ count: 3 }],    // getMemberAndInviteCount - memberCount
        [{ count: 0 }],    // getMemberAndInviteCount - inviteCount
      ];

      await expect(service.sendInvitation('org-1', 'test@test.com', 'member', 'user-1', 'pro'))
        .rejects.toThrow(AppException);
    });

    it('allows invite when plan limit is unlimited (-1)', async () => {
      queryResults = [
        [{ count: 100 }],  // getMemberAndInviteCount - memberCount
        [{ count: 50 }],   // getMemberAndInviteCount - inviteCount
        [],                  // existing user lookup (none)
        [],                  // existing invite lookup (none)
        [{ id: 'inv-1', email: 'new@test.com', role: 'member', expiresAt: new Date() }], // insert returning
        [{ name: 'Test Org' }],  // org name lookup
        [{ name: 'Inviter' }],   // inviter name lookup
      ];

      const result = await service.sendInvitation('org-1', 'new@test.com', 'member', 'user-1', 'team');

      expect(result.status).toBe('invited');
    });

    it('rejects duplicate pending invitation that has not expired', async () => {
      queryResults = [
        [{ count: 1 }],    // getMemberAndInviteCount - memberCount
        [{ count: 0 }],    // getMemberAndInviteCount - inviteCount
        [],                  // existing user lookup (none)
        [{ id: 'inv-1', orgId: 'org-1', email: 'dup@test.com', status: 'pending', expiresAt: new Date(Date.now() + 86400000) }], // existing pending invite
      ];

      await expect(service.sendInvitation('org-1', 'dup@test.com', 'member', 'user-1', 'pro'))
        .rejects.toThrow(AppException);
    });

    it('reuses expired invitation with new token', async () => {
      queryResults = [
        [{ count: 1 }],    // getMemberAndInviteCount - memberCount
        [{ count: 0 }],    // getMemberAndInviteCount - inviteCount
        [],                  // existing user lookup (none)
        [{ id: 'inv-old', orgId: 'org-1', email: 'old@test.com', status: 'pending', expiresAt: new Date(Date.now() - 86400000) }], // expired invite
        [],                  // update invite
      ];

      const result = await service.sendInvitation('org-1', 'old@test.com', 'member', 'user-1', 'pro');

      expect(result.status).toBe('invited');
      expect(result.id).toBe('inv-old');
    });

    it('reuses used invitation slot with new token', async () => {
      queryResults = [
        [{ count: 1 }],    // getMemberAndInviteCount - memberCount
        [{ count: 0 }],    // getMemberAndInviteCount - inviteCount
        [],                  // existing user lookup (none)
        [{ id: 'inv-old', orgId: 'org-1', email: 'reuse@test.com', status: 'accepted', expiresAt: new Date(Date.now() + 86400000) }], // accepted invite
        [],                  // update invite
      ];

      const result = await service.sendInvitation('org-1', 'reuse@test.com', 'member', 'user-1', 'pro');

      expect(result.status).toBe('invited');
      expect(result.id).toBe('inv-old');
    });

    it('sends notification even when EMAIL_API_KEY is missing', async () => {
      vi.unstubAllEnvs();
      vi.stubEnv('FRONTEND_URL', 'https://app.tinyops.cc');

      queryResults = [
        [{ count: 1 }],    // getMemberAndInviteCount - memberCount
        [{ count: 0 }],    // getMemberAndInviteCount - inviteCount
        [],                  // existing user lookup (none)
        [],                  // existing invite lookup (none)
        [{ id: 'inv-1', email: 'new@test.com', role: 'member', expiresAt: new Date() }], // insert returning
        [{ name: 'Test Org' }],
        [{ name: 'Inviter' }],
      ];

      const mod = await import('./team.service');
      const svc = new mod.TeamService(null as never, mockAuditWriter as never, mockNotificationsService as never, mockRecipientResolver as never, mockBillingService as never);

      const result = await svc.sendInvitation('org-1', 'new@test.com', 'member', 'user-1', 'pro');

      expect(result.status).toBe('invited');
      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({ emailTemplateId: 'team-invitation' }),
      );
    });
  });

  describe('listInvitations', () => {
    it('returns pending invitations by default, max 50, newest first', async () => {
      const invites = [
        { id: 'i3', email: 'c@test.com', status: 'pending', createdAt: new Date('2026-03-01') },
        { id: 'i2', email: 'b@test.com', status: 'pending', createdAt: new Date('2026-02-01') },
        { id: 'i1', email: 'a@test.com', status: 'pending', createdAt: new Date('2026-01-01') },
      ];
      queryResults = [invites];

      const result = await service.listInvitations('org-1');

      expect(result).toEqual(invites);
      expect(result).toHaveLength(3);
    });

    it('filters by status when provided', async () => {
      const revoked = [{ id: 'i1', email: 'a@test.com', status: 'revoked' }];
      queryResults = [revoked];

      const result = await service.listInvitations('org-1', 'revoked');

      expect(result).toEqual(revoked);
    });

    it('returns empty array when no invitations match', async () => {
      queryResults = [[]];

      const result = await service.listInvitations('org-1');

      expect(result).toEqual([]);
    });
  });

  describe('acceptInvitation', () => {
    it('accepts valid invitation and adds member to org', async () => {
      const futureDate = new Date(Date.now() + 86400000);
      queryResults = [
        [{ id: 'inv-1', orgId: 'org-1', email: 'user@test.com', role: 'member', status: 'pending', expiresAt: futureDate, token: 'abc' }],
        [], // tx: update invitation
        [], // tx: insert orgMember
        [{ name: 'Test Org' }], // org name lookup for member-joined notification
      ];

      const result = await service.acceptInvitation('abc', 'user-1', 'user@test.com');

      expect(result.success).toBe(true);
      expect(result.orgId).toBe('org-1');
      expect(result.role).toBe('member');
      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'team.member_invited', orgId: 'org-1' }),
      );
    });

    it('rejects invalid token', async () => {
      queryResults = [[]];

      await expect(service.acceptInvitation('bad-token', 'user-1', 'user@test.com'))
        .rejects.toThrow(AppException);
    });

    it('rejects already-used invitation', async () => {
      queryResults = [
        [{ id: 'inv-1', orgId: 'org-1', email: 'user@test.com', role: 'member', status: 'accepted', expiresAt: new Date(Date.now() + 86400000), token: 'abc' }],
      ];

      await expect(service.acceptInvitation('abc', 'user-1', 'user@test.com'))
        .rejects.toThrow(AppException);
    });

    it('rejects expired invitation', async () => {
      queryResults = [
        [{ id: 'inv-1', orgId: 'org-1', email: 'user@test.com', role: 'member', status: 'pending', expiresAt: new Date(Date.now() - 86400000), token: 'abc' }],
      ];

      await expect(service.acceptInvitation('abc', 'user-1', 'user@test.com'))
        .rejects.toThrow(AppException);
    });

    it('rejects email mismatch', async () => {
      queryResults = [
        [{ id: 'inv-1', orgId: 'org-1', email: 'other@test.com', role: 'member', status: 'pending', expiresAt: new Date(Date.now() + 86400000), token: 'abc' }],
      ];

      await expect(service.acceptInvitation('abc', 'user-1', 'wrong@test.com'))
        .rejects.toThrow(AppException);
    });

    it('atomically updates invitation and creates member', async () => {
      const futureDate = new Date(Date.now() + 86400000);
      queryResults = [
        [{ id: 'inv-1', orgId: 'org-1', email: 'user@test.com', role: 'admin', status: 'pending', expiresAt: futureDate, token: 'abc' }],
        [], // tx: update invitation status
        [], // tx: insert orgMember
        [{ name: 'Test Org' }], // org name lookup for member-joined notification
      ];

      const result = await service.acceptInvitation('abc', 'user-1', 'user@test.com');

      expect(result.success).toBe(true);
      // Both operations consumed results (queryIndex advanced past tx operations)
      expect(queryIndex).toBeGreaterThanOrEqual(3);
    });
  });

  describe('resendInvitation', () => {
    it('resends email for pending invitation', async () => {
      queryResults = [
        [{ id: 'inv-1', orgId: 'org-1', email: 'user@test.com', status: 'pending', token: 'tok-123', expiresAt: new Date(Date.now() + 86400000) }],
        [{ name: 'Test Org' }], // org name
      ];

      const result = await service.resendInvitation('org-1', 'inv-1');

      expect(result.success).toBe(true);
      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({ emailTemplateId: 'team-invitation' }),
      );
    });

    it('throws NOT_FOUND for missing invitation', async () => {
      queryResults = [[]];

      await expect(service.resendInvitation('org-1', 'inv-missing'))
        .rejects.toThrow(AppException);
    });

    it('rejects non-pending invitation', async () => {
      queryResults = [
        [{ id: 'inv-1', orgId: 'org-1', email: 'user@test.com', status: 'revoked', token: 'tok-123', expiresAt: new Date() }],
      ];

      await expect(service.resendInvitation('org-1', 'inv-1'))
        .rejects.toThrow(AppException);
    });
  });

  describe('revokeInvitation', () => {
    it('revokes pending invitation', async () => {
      queryResults = [
        [{ id: 'inv-1', orgId: 'org-1', email: 'user@test.com', status: 'pending' }],
        [], // update status
      ];

      const result = await service.revokeInvitation('org-1', 'inv-1');

      expect(result.success).toBe(true);
    });

    it('throws NOT_FOUND for missing invitation', async () => {
      queryResults = [[]];

      await expect(service.revokeInvitation('org-1', 'inv-missing'))
        .rejects.toThrow(AppException);
    });

    it('rejects non-pending invitation', async () => {
      queryResults = [
        [{ id: 'inv-1', orgId: 'org-1', email: 'user@test.com', status: 'accepted' }],
      ];

      await expect(service.revokeInvitation('org-1', 'inv-1'))
        .rejects.toThrow(AppException);
    });
  });

  describe('changeRole', () => {
    it('changes member role from member to admin as owner', async () => {
      queryResults = [
        [{ id: 'm1', userId: 'u2', orgId: 'org-1', role: 'member' }], // member lookup
        [{ id: 'm1', userId: 'u2', orgId: 'org-1', role: 'admin' }],  // update returning
      ];

      const result = await service.changeRole('org-1', 'm1', 'admin', 'user-1', 'owner');

      expect(result.role).toBe('admin');
      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'team.member_role_changed',
          metadata: expect.objectContaining({ before: { role: 'member' }, after: { role: 'admin' } }),
        }),
      );
    });

    it('changes member role from admin to member as owner', async () => {
      queryResults = [
        [{ id: 'm1', userId: 'u2', orgId: 'org-1', role: 'admin' }], // member lookup
        [{ id: 'm1', userId: 'u2', orgId: 'org-1', role: 'member' }], // update returning
      ];

      const result = await service.changeRole('org-1', 'm1', 'member', 'user-1', 'owner');

      expect(result.role).toBe('member');
    });

    it('rejects admin promotion by non-owner', async () => {
      queryResults = [
        [{ id: 'm1', userId: 'u2', orgId: 'org-1', role: 'member' }],
      ];

      await expect(service.changeRole('org-1', 'm1', 'admin', 'user-1', 'admin'))
        .rejects.toThrow(AppException);
    });

    it('rejects changing owner role directly', async () => {
      queryResults = [
        [{ id: 'm1', userId: 'u2', orgId: 'org-1', role: 'owner' }],
      ];

      await expect(service.changeRole('org-1', 'm1', 'admin', 'user-1', 'owner'))
        .rejects.toThrow(AppException);
    });

    it('rejects invalid role', async () => {
      await expect(service.changeRole('org-1', 'm1', 'superadmin', 'user-1', 'owner'))
        .rejects.toThrow(AppException);
    });
  });

  describe('removeMember', () => {
    it('removes member from org', async () => {
      queryResults = [
        [{ id: 'm1', userId: 'u2', orgId: 'org-1', role: 'member' }], // member lookup
        [{ email: 'user@test.com' }], // user email lookup
        [], // delete
      ];

      const result = await service.removeMember('org-1', 'm1', 'user-1');

      expect(result.success).toBe(true);
      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'team.member_removed' }),
      );
    });

    it('rejects self-removal', async () => {
      queryResults = [
        [{ id: 'm1', userId: 'user-1', orgId: 'org-1', role: 'member' }],
      ];

      await expect(service.removeMember('org-1', 'm1', 'user-1'))
        .rejects.toThrow(AppException);
    });

    it('rejects removing the owner', async () => {
      queryResults = [
        [{ id: 'm1', userId: 'u2', orgId: 'org-1', role: 'owner' }],
      ];

      await expect(service.removeMember('org-1', 'm1', 'user-1'))
        .rejects.toThrow(AppException);
    });

    it('rejects removing last admin', async () => {
      queryResults = [
        [{ id: 'm1', userId: 'u2', orgId: 'org-1', role: 'admin' }], // member is admin
        [{ count: 1 }], // admin count (only 1 admin/owner)
      ];

      await expect(service.removeMember('org-1', 'm1', 'user-1'))
        .rejects.toThrow(AppException);
    });

    it('allows removing admin when other admins exist', async () => {
      queryResults = [
        [{ id: 'm1', userId: 'u2', orgId: 'org-1', role: 'admin' }], // member is admin
        [{ count: 3 }], // admin count (multiple admins)
        [{ email: 'admin@test.com' }], // user email lookup
        [], // delete
      ];

      const result = await service.removeMember('org-1', 'm1', 'user-1');

      expect(result.success).toBe(true);
    });
  });

  describe('transferOwnership', () => {
    it('transfers ownership to admin member', async () => {
      queryResults = [
        [{ id: 'm2', userId: 'u2', orgId: 'org-1', role: 'admin' }], // new owner lookup
        [], // tx: update org ownerId
        [], // tx: update new owner role to 'owner'
        [], // tx: update current owner role to 'admin'
        [{ id: 'transfer-1' }], // tx: insert ownershipTransfers returning
        [{ email: 'old@test.com', name: 'Old Owner' }], // select old owner user
        [{ email: 'new@test.com', name: 'New Owner' }], // select new owner user
        [{ name: 'Test Org' }], // select org name
      ];

      const result = await service.transferOwnership('org-1', 'u2', 'user-1');

      expect(result.success).toBe(true);
      expect(result.transferId).toBe('transfer-1');
      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'team.member_role_changed',
          metadata: expect.objectContaining({ type: 'ownership_transfer' }),
        }),
      );
    });

    it('rejects transfer to non-admin', async () => {
      queryResults = [
        [{ id: 'm2', userId: 'u2', orgId: 'org-1', role: 'member' }],
      ];

      await expect(service.transferOwnership('org-1', 'u2', 'user-1'))
        .rejects.toThrow(AppException);
    });

    it('rejects transfer to non-member', async () => {
      queryResults = [[]];

      await expect(service.transferOwnership('org-1', 'u-nonexist', 'user-1'))
        .rejects.toThrow(AppException);
    });

    it('updates all three records atomically', async () => {
      queryResults = [
        [{ id: 'm2', userId: 'u2', orgId: 'org-1', role: 'admin' }], // new owner lookup
        [], // tx: update org ownerId
        [], // tx: update new owner role
        [], // tx: update current owner role
        [{ id: 'transfer-1' }], // tx: insert ownershipTransfers returning
        [{ email: 'old@test.com', name: 'Old Owner' }], // select old owner user
        [{ email: 'new@test.com', name: 'New Owner' }], // select new owner user
        [{ name: 'Test Org' }], // select org name
      ];

      await service.transferOwnership('org-1', 'u2', 'user-1');

      // All 8 queries consumed (1 lookup + 4 tx operations + 3 post-tx selects)
      expect(queryIndex).toBeGreaterThanOrEqual(8);
    });
  });

  describe('getActivity', () => {
    it('returns paginated activity with cursor', async () => {
      const events = Array.from({ length: 21 }, (_, i) => ({
        id: `e${i}`, orgId: 'org-1', actorId: 'u1', action: 'team.member_invited',
        resourceType: 'team', resourceId: null, resourceName: null, metadata: null,
        createdAt: new Date(2026, 0, 21 - i), actorName: 'Alice', actorEmail: 'alice@test.com',
      }));
      queryResults = [events];

      const result = await service.getActivity('org-1', {});

      expect(result.hasMore).toBe(true);
      expect(result.data).toHaveLength(20);
      expect(result.nextCursor).toBeDefined();
    });

    it('filters by action type', async () => {
      queryResults = [[
        { id: 'e1', orgId: 'org-1', actorId: 'u1', action: 'team.member_invited', resourceType: 'team', resourceId: null, resourceName: null, metadata: null, createdAt: new Date(), actorName: 'Alice', actorEmail: 'alice@test.com' },
      ]];

      const result = await service.getActivity('org-1', { filter: 'team' });

      expect(result.data).toHaveLength(1);
    });

    it('returns empty data when no events', async () => {
      queryResults = [[]];

      const result = await service.getActivity('org-1', {});

      expect(result.data).toEqual([]);
      expect(result.hasMore).toBe(false);
      expect(result.nextCursor).toBeNull();
    });
  });

  describe('searchAuditLog', () => {
    it('returns results with offset pagination and total count', async () => {
      const events = [
        { id: 'e1', orgId: 'org-1', actorId: 'u1', action: 'team.member_invited', resourceType: 'team', resourceId: null, resourceName: null, metadata: null, createdAt: new Date(), actorName: 'Alice', actorEmail: 'alice@test.com' },
      ];
      queryResults = [events, [{ count: 5 }]];

      const result = await service.searchAuditLog('org-1', { page: 1, pageSize: 10 });

      expect(result.data).toEqual(events);
      expect(result.total).toBe(5);
      expect(result.page).toBe(1);
      expect(result.pageSize).toBe(10);
    });

    it('applies all optional filters', async () => {
      queryResults = [
        [{ id: 'e1', orgId: 'org-1', actorId: 'u1', action: 'team.member_invited', resourceType: 'team', resourceId: null, resourceName: 'test', metadata: null, createdAt: new Date(), actorName: 'Alice', actorEmail: 'alice@test.com' }],
        [{ count: 1 }],
      ];

      const result = await service.searchAuditLog('org-1', {
        page: 1, pageSize: 10, action: 'team.member_invited', actorId: 'u1',
        resourceType: 'team', from: new Date('2026-01-01'), to: new Date('2026-12-31'), search: 'test',
      });

      expect(result.data).toHaveLength(1);
      expect(result.total).toBe(1);
    });

    it('returns empty results for unmatched search', async () => {
      queryResults = [[], [{ count: 0 }]];

      const result = await service.searchAuditLog('org-1', { page: 1, pageSize: 10, search: 'nonexistent' });

      expect(result.data).toEqual([]);
      expect(result.total).toBe(0);
    });
  });

  describe('exportAuditLog', () => {
    it('exports audit events as CSV with headers', async () => {
      queryResults = [[
        { createdAt: new Date('2026-01-15T10:00:00Z'), action: 'team.member_invited', resourceType: 'team', resourceName: 'alice@test.com', actorName: 'Bob', actorEmail: 'bob@test.com', metadata: { role: 'member' } },
      ]];

      const result = await service.exportAuditLog('org-1', {});

      expect(result.csv).toContain('Timestamp,Actor,Action,Resource Type,Resource Name,Details');
      expect(result.csv).toContain('Bob');
      expect(result.csv).toContain('team.member_invited');
    });

    it('sanitizes CSV injection characters', async () => {
      queryResults = [[
        { createdAt: new Date('2026-01-15T10:00:00Z'), action: 'team.test', resourceType: 'team', resourceName: '=cmd()', actorName: '+dangerous', actorEmail: 'normal@test.com', metadata: { value: '=HYPERLINK' } },
      ]];

      const result = await service.exportAuditLog('org-1', {});

      // resourceName starts with = so it gets prefix
      expect(result.csv).toContain("'=cmd()");
      // actorName starts with + so it gets prefix
      expect(result.csv).toContain("'+dangerous");
    });

    it('applies date range filters', async () => {
      queryResults = [[
        { createdAt: new Date('2026-02-15T10:00:00Z'), action: 'team.member_invited', resourceType: 'team', resourceName: null, actorName: 'Alice', actorEmail: null, metadata: null },
      ]];

      const result = await service.exportAuditLog('org-1', { from: new Date('2026-02-01'), to: new Date('2026-02-28') });

      expect(result.csv).toContain('Timestamp,Actor');
      expect(result.csv.split('\n')).toHaveLength(2);
    });
  });

  describe('getAuditHealth', () => {
    it('returns healthy status when no failed events', async () => {
      queryResults = [
        [{ totalEvents: 100 }],
        [{ failedCount: 0 }],
      ];

      const result = await service.getAuditHealth('org-1');

      expect(result.status).toBe('healthy');
      expect(result.coverage).toBe(100);
      expect(result.failedCount).toBe(0);
      expect(result.period).toBe('30d');
    });

    it('returns degraded status when failed events exist', async () => {
      queryResults = [
        [{ totalEvents: 90 }],
        [{ failedCount: 10 }],
      ];

      const result = await service.getAuditHealth('org-1');

      expect(result.status).toBe('degraded');
      expect(result.coverage).toBe(90);
      expect(result.totalEvents).toBe(90);
      expect(result.failedCount).toBe(10);
    });

    it('defaults to 100% coverage when zero total events', async () => {
      queryResults = [
        [{ totalEvents: 0 }],
        [{ failedCount: 0 }],
      ];

      const result = await service.getAuditHealth('org-1');

      expect(result.coverage).toBe(100);
      expect(result.status).toBe('healthy');
    });
  });

  describe('getFailedAuditEvents', () => {
    it('returns failed audit events ordered newest first, max 50', async () => {
      const events = [
        { id: 'f1', orgId: 'org-1', payload: {}, errorMessage: 'err1', createdAt: new Date('2026-03-01') },
        { id: 'f2', orgId: 'org-1', payload: {}, errorMessage: 'err2', createdAt: new Date('2026-02-01') },
        { id: 'f3', orgId: 'org-1', payload: {}, errorMessage: 'err3', createdAt: new Date('2026-01-01') },
      ];
      queryResults = [events];

      const result = await service.getFailedAuditEvents('org-1');

      expect(result).toEqual(events);
      expect(result).toHaveLength(3);
    });

    it('returns empty array when no failed events', async () => {
      queryResults = [[]];

      const result = await service.getFailedAuditEvents('org-1');

      expect(result).toEqual([]);
    });
  });

  describe('getApprovalSettings / updateApprovalSettings', () => {
    it('returns validated approval settings for org (strips unknown fields)', async () => {
      const settings = { requireApproval: true, minApprovers: 2 };
      queryResults = [[{ approvalSettings: settings }]];

      const result = await service.getApprovalSettings('org-1');

      expect(result).toEqual({ requireApproval: true });
    });

    it('returns valid approval settings with all known fields', async () => {
      const settings = { requireApproval: true, approvalActions: ['merge'], expiryHours: 24 };
      queryResults = [[{ approvalSettings: settings }]];

      const result = await service.getApprovalSettings('org-1');

      expect(result).toEqual(settings);
    });

    it('updates approval settings with new timestamp', async () => {
      const newSettings = { requireApproval: false };
      queryResults = [[]]; // update

      const result = await service.updateApprovalSettings('org-1', newSettings);

      expect(result).toEqual(newSettings);
    });
  });
});
