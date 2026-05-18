import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockListByOrg = vi.fn();
const mockExecuteAction = vi.fn();
const mockDbSelect = vi.fn();

vi.mock('@tinyops/db', () => {
  const chain = {
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockImplementation(() => mockDbSelect()),
  };
  return {
    getDb: () => ({ select: () => chain }),
    rules: { orgId: 'orgId', packId: 'packId', actionConfig: 'actionConfig' },
    users: { id: 'id', email: 'email', name: 'name' },
    notificationDeliveryLog: {},
  };
});

vi.mock('drizzle-orm', () => ({
  eq: (...a: unknown[]) => a,
  and: (...a: unknown[]) => a,
  desc: (...a: unknown[]) => a,
  gte: (...a: unknown[]) => a,
  sql: () => '',
  isNotNull: (...a: unknown[]) => a,
}));

import { NotificationsController } from './notifications.controller';

function makeController() {
  const integrationsService = {
    listByOrg: mockListByOrg,
    executeAction: mockExecuteAction,
  };
  return new NotificationsController(
    {} as never, // notificationsService
    {} as never, // triggerProcessor
    {} as never, // heartbeatService
    {} as never, // suppressionService
    integrationsService as never, // integrationsService
    null as never, // redis
  );
}

function makeReq(orgId = 'org-1', userId = 'user-1') {
  return { user: { orgId, userId, orgRole: 'owner' } } as never;
}

describe('NotificationsController — test-slack', () => {
  let controller: NotificationsController;

  beforeEach(() => {
    vi.clearAllMocks();
    controller = makeController();
    mockListByOrg.mockResolvedValue([]);
    mockExecuteAction.mockResolvedValue({ success: true, data: { sent: true } });
    mockDbSelect.mockResolvedValue([]);
  });

  it('sends to explicit channel from body', async () => {
    const result = await controller.sendTestSlackNotification(makeReq(), { channel: '#dev-alerts' });

    expect(mockExecuteAction).toHaveBeenCalledWith(
      'org-1', 'slack', 'send_message',
      expect.objectContaining({ channel: 'dev-alerts' }),
    );
    expect(result).toEqual({ success: true, channel: 'dev-alerts' });
  });

  it('strips # from explicit channel', async () => {
    await controller.sendTestSlackNotification(makeReq(), { channel: '#general' });

    expect(mockExecuteAction).toHaveBeenCalledWith(
      'org-1', 'slack', 'send_message',
      expect.objectContaining({ channel: 'general' }),
    );
  });

  it('uses channel from integration config when body is empty', async () => {
    mockListByOrg.mockResolvedValue([
      { provider: 'slack', config: { channel: '#team-alerts' } },
    ]);

    await controller.sendTestSlackNotification(makeReq(), {});

    expect(mockExecuteAction).toHaveBeenCalledWith(
      'org-1', 'slack', 'send_message',
      expect.objectContaining({ channel: 'team-alerts' }),
    );
  });

  it('discovers channel from pack rules when integration config has no channel', async () => {
    mockListByOrg.mockResolvedValue([{ provider: 'slack', config: {} }]);
    mockDbSelect.mockResolvedValue([
      { actionConfig: { provider: 'github', method: 'pr_comment', params: { body: 'hi' } } },
      { actionConfig: { provider: 'slack', method: 'send_message', params: { channel: '#dev-alerts', message: 'test' } } },
    ]);

    await controller.sendTestSlackNotification(makeReq(), {});

    expect(mockExecuteAction).toHaveBeenCalledWith(
      'org-1', 'slack', 'send_message',
      expect.objectContaining({ channel: 'dev-alerts' }),
    );
  });

  it('skips non-slack pack rules during channel discovery', async () => {
    mockListByOrg.mockResolvedValue([{ provider: 'slack', config: {} }]);
    mockDbSelect.mockResolvedValue([
      { actionConfig: { provider: 'github', method: 'pr_comment', params: { body: 'comment' } } },
    ]);

    await controller.sendTestSlackNotification(makeReq(), {});

    expect(mockExecuteAction).toHaveBeenCalledWith(
      'org-1', 'slack', 'send_message',
      expect.objectContaining({ channel: 'general' }),
    );
  });

  it('falls back to general when no channel found anywhere', async () => {
    mockListByOrg.mockResolvedValue([]);
    mockDbSelect.mockResolvedValue([]);

    await controller.sendTestSlackNotification(makeReq(), {});

    expect(mockExecuteAction).toHaveBeenCalledWith(
      'org-1', 'slack', 'send_message',
      expect.objectContaining({ channel: 'general' }),
    );
  });

  it('throws SERVICE_UNAVAILABLE when Slack returns error', async () => {
    mockExecuteAction.mockResolvedValue({ success: false, error: 'channel_not_found' });

    await expect(
      controller.sendTestSlackNotification(makeReq(), { channel: 'nonexistent' }),
    ).rejects.toThrow('channel_not_found');
  });
});
