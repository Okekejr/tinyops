import { describe, it, expect, vi, beforeEach } from 'vitest';
import { InvitationReminderProcessor } from './invitation-reminder.processor';

vi.mock('../../common/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('../../common/app-config', () => ({
  appConfig: { frontendUrl: 'https://app.tinyops.cc' },
}));

let queryResults: unknown[] = [];
let queryIndex = 0;

vi.mock('@tinyops/db', () => {
  const createChain = () => {
    const chain: Record<string, unknown> = {};
    const methods = ['select', 'from', 'where', 'innerJoin', 'limit'];
    for (const m of methods) {
      chain[m] = (..._args: unknown[]) => {
        if (m === 'where') {
          const result = queryResults[queryIndex] ?? [];
          queryIndex++;
          return Promise.resolve(result);
        }
        return chain;
      };
    }
    chain.then = (resolve: (v: unknown) => void) => {
      const result = queryResults[queryIndex] ?? [];
      queryIndex++;
      return Promise.resolve(result).then(resolve);
    };
    return chain;
  };

  return {
    getDb: () => ({ select: () => createChain() }),
    teamInvitations: { id: 'id', email: 'email', role: 'role', token: 'token', expiresAt: 'expiresAt', orgId: 'orgId', status: 'status' },
    organizations: { id: 'id', name: 'name' },
  };
});

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
  gt: () => 'gt',
  lt: () => 'lt',
}));

function createInvitation(overrides: Record<string, unknown> = {}) {
  const now = new Date();
  return {
    id: 'inv-1',
    email: 'invitee@example.com',
    role: 'member',
    token: 'tok_abc',
    expiresAt: new Date(now.getTime() + 1 * 24 * 60 * 60 * 1000),
    orgId: 'org-1',
    orgName: 'Test Org',
    ...overrides,
  };
}

describe('InvitationReminderProcessor', () => {
  let mockNotifications: { notify: ReturnType<typeof vi.fn> };
  let processor: InvitationReminderProcessor;

  beforeEach(() => {
    queryResults = [];
    queryIndex = 0;
    mockNotifications = { notify: vi.fn().mockResolvedValue({ sent: 1, failed: 0, failedRecipients: [] }) };
    processor = new InvitationReminderProcessor(mockNotifications as never, { beat: vi.fn() } as never);
  });

  it('sends reminder for invitations expiring within 2 days', async () => {
    queryResults = [[createInvitation()]];

    await processor.process({ data: {} } as never);

    expect(mockNotifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'team_updates',
        resourceType: 'invitation',
        resourceId: 'inv-1',
        severity: 'warning',
      }),
    );
  });

  it('calculates daysLeft correctly', async () => {
    const now = new Date();
    queryResults = [[
      createInvitation({ id: 'inv-1', expiresAt: new Date(now.getTime() + 1 * 24 * 60 * 60 * 1000) }),
      createInvitation({ id: 'inv-2', expiresAt: new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000) }),
    ]];

    await processor.process({ data: {} } as never);

    expect(mockNotifications.notify).toHaveBeenCalledTimes(2);
    const firstCall = mockNotifications.notify.mock.calls[0][0];
    expect(firstCall.emailData.daysLeft).toBe(1);
    const secondCall = mockNotifications.notify.mock.calls[1][0];
    expect(secondCall.emailData.daysLeft).toBe(2);
  });

  it('uses correct suppressionKey per invitation', async () => {
    queryResults = [[createInvitation({ id: 'inv-42' })]];

    await processor.process({ data: {} } as never);

    expect(mockNotifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({ suppressionKey: 'invitation-reminder:inv-42' }),
    );
  });

  it('uses 24-hour suppression window', async () => {
    queryResults = [[createInvitation()]];

    await processor.process({ data: {} } as never);

    expect(mockNotifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({ suppressionWindowMs: 24 * 3_600_000 }),
    );
  });

  it('processes in batches of 10', async () => {
    const invitations = Array.from({ length: 12 }, (_, i) =>
      createInvitation({ id: `inv-${i}`, email: `user${i}@test.com` }),
    );
    queryResults = [invitations];

    await processor.process({ data: {} } as never);

    expect(mockNotifications.notify).toHaveBeenCalledTimes(12);
  });

  it('continues processing when single notification fails', async () => {
    queryResults = [[createInvitation({ id: 'inv-1' }), createInvitation({ id: 'inv-2' })]];
    mockNotifications.notify
      .mockRejectedValueOnce(new Error('Send failed'))
      .mockResolvedValueOnce({ sent: 1, failed: 0, failedRecipients: [] });

    await processor.process({ data: {} } as never);

    expect(mockNotifications.notify).toHaveBeenCalledTimes(2);
  });

  it('handles empty result set gracefully', async () => {
    queryResults = [[]];

    await processor.process({ data: {} } as never);

    expect(mockNotifications.notify).not.toHaveBeenCalled();
  });

  it('includes correct email template and subject', async () => {
    queryResults = [[createInvitation({ orgName: 'Acme Corp' })]];

    await processor.process({ data: {} } as never);

    expect(mockNotifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        emailTemplateId: 'invitation-reminder',
        emailSubject: 'Your invitation to Acme Corp expires soon',
      }),
    );
  });

  it('includes invitation token in actionUrl', async () => {
    queryResults = [[createInvitation({ token: 'tok_xyz' })]];

    await processor.process({ data: {} } as never);

    expect(mockNotifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        actionUrl: 'https://app.tinyops.cc/invite/tok_xyz',
      }),
    );
  });
});
