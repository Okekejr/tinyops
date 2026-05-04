import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DEPLOY_SAFETY_PACK_ID } from '@tinyops/shared';

vi.mock('@nestjs/common', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, Injectable: () => () => {} };
});
vi.mock('@nestjs/event-emitter', () => ({ OnEvent: () => () => () => {} }));
vi.mock('@nestjs/bullmq', () => ({ InjectQueue: () => () => {} }));
vi.mock('ioredis', () => ({ default: class {} }));

const mockGetConfig = vi.fn();
const mockUpdateConfig = vi.fn();
const mockValidateUrl = vi.fn();
const mockCheck = vi.fn();
const mockExecuteAction = vi.fn();
const mockAuditWrite = vi.fn();
const mockQueueAdd = vi.fn();
let mockRedis: { set: ReturnType<typeof vi.fn> } | null;

let DeploySafetyService: typeof import('./deploy-safety.service').DeploySafetyService;

function createService() {
  return new DeploySafetyService(
    { getConfig: mockGetConfig, updateConfig: mockUpdateConfig } as never,
    { validateUrl: mockValidateUrl, check: mockCheck } as never,
    { executeAction: mockExecuteAction } as never,
    { write: mockAuditWrite } as never,
    { add: mockQueueAdd } as never,
    mockRedis as never,
  );
}

beforeEach(async () => {
  vi.clearAllMocks();
  mockRedis = { set: vi.fn() };
  const mod = await import('./deploy-safety.service');
  DeploySafetyService = mod.DeploySafetyService;
  mockGetConfig.mockResolvedValue({});
  mockUpdateConfig.mockImplementation((_orgId: string, _packId: string, cfg: unknown) => Promise.resolve(cfg));
  mockExecuteAction.mockResolvedValue({ success: true, data: { deploymentId: 'dpl_1', url: 'https://app.vercel.app', note: 'Rebuilding' } });
  mockAuditWrite.mockResolvedValue(undefined);
  mockQueueAdd.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('DeploySafetyService', () => {
  describe('handleRuleCompleted', () => {
    const basePayload = {
      ruleId: 'rule-1',
      orgId: 'org-1',
      packId: DEPLOY_SAFETY_PACK_ID,
      mode: 'live',
      triggerData: { head_commit: { id: 'abc1234567', author: { name: 'Alice' } }, repository: { full_name: 'org/repo' } },
    };

    it('ignores events for non-deploy-safety packs', async () => {
      const svc = createService();
      await svc.handleRuleCompleted({ ...basePayload, packId: 'other-pack' });
      expect(mockGetConfig).not.toHaveBeenCalled();
    });

    it('ignores events in shadow mode', async () => {
      const svc = createService();
      await svc.handleRuleCompleted({ ...basePayload, mode: 'shadow' });
      expect(mockGetConfig).not.toHaveBeenCalled();
    });

    it('does not enqueue when config has no healthUrl', async () => {
      mockGetConfig.mockResolvedValue({});
      const svc = createService();
      await svc.handleRuleCompleted(basePayload);
      expect(mockQueueAdd).not.toHaveBeenCalled();
    });

    it('enqueues health check with correct delay from config', async () => {
      mockGetConfig.mockResolvedValue({ healthUrl: 'https://app.com/health', delayMinutes: 10, slackChannel: '#ops' });
      const svc = createService();
      await svc.handleRuleCompleted(basePayload);
      expect(mockQueueAdd).toHaveBeenCalledOnce();
      const [, jobData, opts] = mockQueueAdd.mock.calls[0];
      expect(jobData.healthUrl).toBe('https://app.com/health');
      expect(jobData.slackChannel).toBe('#ops');
      expect(opts.delay).toBe(10 * 60 * 1000);
    });

    it('enqueues with default 5-minute delay and #deploys channel when not configured', async () => {
      mockGetConfig.mockResolvedValue({ healthUrl: 'https://app.com/health' });
      const svc = createService();
      await svc.handleRuleCompleted(basePayload);
      const [, jobData, opts] = mockQueueAdd.mock.calls[0];
      expect(opts.delay).toBe(5 * 60 * 1000);
      expect(jobData.slackChannel).toBe('#deploys');
    });

    it('logs warning but does not throw when queue.add fails', async () => {
      mockGetConfig.mockResolvedValue({ healthUrl: 'https://app.com/health' });
      mockQueueAdd.mockRejectedValue(new Error('queue down'));
      const svc = createService();
      await expect(svc.handleRuleCompleted(basePayload)).resolves.toBeUndefined();
    });
  });

  describe('handleRuleCompleted — triggerData extraction', () => {
    it('uses "unknown" defaults when triggerData has no head_commit or repository', async () => {
      mockGetConfig.mockResolvedValue({ healthUrl: 'https://app.com/health' });
      const svc = createService();
      await svc.handleRuleCompleted({
        ruleId: 'rule-1', orgId: 'org-1', packId: DEPLOY_SAFETY_PACK_ID, mode: 'live', triggerData: {},
      });
      const [, jobData] = mockQueueAdd.mock.calls[0];
      expect(jobData.deployCommit).toBe('unknown');
      expect(jobData.deployAuthor).toBe('unknown');
      expect(jobData.repo).toBe('unknown');
    });

    it('extracts deployCommit, deployAuthor, repo from well-formed triggerData', async () => {
      mockGetConfig.mockResolvedValue({ healthUrl: 'https://app.com/health' });
      const svc = createService();
      await svc.handleRuleCompleted({
        ruleId: 'rule-1', orgId: 'org-1', packId: DEPLOY_SAFETY_PACK_ID, mode: 'live',
        triggerData: { head_commit: { id: 'abc1234567890', author: { name: 'Bob' } }, repository: { full_name: 'team/app' } },
      });
      const [, jobData] = mockQueueAdd.mock.calls[0];
      expect(jobData.deployCommit).toBe('abc1234');
      expect(jobData.deployAuthor).toBe('Bob');
      expect(jobData.repo).toBe('team/app');
    });
  });

  describe('getPackConfig', () => {
    it('delegates to packSettingsService.getConfig with orgId and DEPLOY_SAFETY_PACK_ID', async () => {
      mockGetConfig.mockResolvedValue({ healthUrl: 'https://app.com' });
      const svc = createService();
      const result = await svc.getPackConfig('org-1');
      expect(mockGetConfig).toHaveBeenCalledWith('org-1', DEPLOY_SAFETY_PACK_ID);
      expect(result).toEqual({ healthUrl: 'https://app.com' });
    });
  });

  describe('updatePackConfig', () => {
    it('validates healthUrl via HealthCheckService when provided', async () => {
      const svc = createService();
      await svc.updatePackConfig('org-1', { healthUrl: 'https://app.com/health' });
      expect(mockValidateUrl).toHaveBeenCalledWith('https://app.com/health');
    });

    it('skips URL validation when healthUrl is not provided', async () => {
      const svc = createService();
      await svc.updatePackConfig('org-1', { slackChannel: 'deploys' });
      expect(mockValidateUrl).not.toHaveBeenCalled();
    });

    it('rejects delayMinutes < 1', async () => {
      const svc = createService();
      await expect(svc.updatePackConfig('org-1', { delayMinutes: 0 })).rejects.toThrow('between 1 and 30');
    });

    it('rejects delayMinutes > 30', async () => {
      const svc = createService();
      await expect(svc.updatePackConfig('org-1', { delayMinutes: 31 })).rejects.toThrow('between 1 and 30');
    });

    it('accepts delayMinutes between 1 and 30', async () => {
      const svc = createService();
      const result = await svc.updatePackConfig('org-1', { delayMinutes: 15 });
      expect(result).toMatchObject({ delayMinutes: 15 });
    });

    it('allows config when delayMinutes is null/undefined', async () => {
      const svc = createService();
      const result = await svc.updatePackConfig('org-1', {});
      expect(result).toBeDefined();
    });

    it('rejects slackChannel containing newline character', async () => {
      const svc = createService();
      await expect(svc.updatePackConfig('org-1', { slackChannel: 'chan\nnel' } as never)).rejects.toThrow('invalid characters');
    });

    it('rejects slackChannel containing double quote', async () => {
      const svc = createService();
      await expect(svc.updatePackConfig('org-1', { slackChannel: 'chan"nel' } as never)).rejects.toThrow('invalid characters');
    });

    it('rejects slackChannel containing hash character', async () => {
      const svc = createService();
      await expect(svc.updatePackConfig('org-1', { slackChannel: '#deploys' } as never)).rejects.toThrow('invalid characters');
    });

    it('rejects deployBranch containing colon-space sequence', async () => {
      const svc = createService();
      await expect(svc.updatePackConfig('org-1', { deployBranch: 'main: prod' } as never)).rejects.toThrow('invalid characters');
    });

    it('rejects vercelProject containing YAML special characters', async () => {
      const svc = createService();
      await expect(svc.updatePackConfig('org-1', { vercelProject: 'project\nname' } as never)).rejects.toThrow('invalid characters');
    });

    it('accepts clean string values without special characters', async () => {
      const svc = createService();
      const result = await svc.updatePackConfig('org-1', { slackChannel: 'deploys', deployBranch: 'main', vercelProject: 'my-app' } as never);
      expect(result).toMatchObject({ slackChannel: 'deploys', deployBranch: 'main', vercelProject: 'my-app' });
    });

    it('delegates to packSettingsService.updateConfig on success', async () => {
      const svc = createService();
      await svc.updatePackConfig('org-1', { delayMinutes: 5 });
      expect(mockUpdateConfig).toHaveBeenCalledWith('org-1', DEPLOY_SAFETY_PACK_ID, { delayMinutes: 5 });
    });
  });

  describe('triggerRollback', () => {
    it('acquires Redis rate-limit lock before rollback', async () => {
      mockRedis!.set.mockResolvedValue('OK');
      const svc = createService();
      await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(mockRedis!.set).toHaveBeenCalledWith(
        expect.stringContaining('rollback:rate:org-1'),
        '1', 'EX', 300, 'NX',
      );
    });

    it('returns error with fixed 5-minute cooldown message when rate-limit lock not acquired', async () => {
      mockRedis!.set.mockResolvedValue(null);
      const svc = createService();
      const result = await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(result.success).toBe(false);
      expect(result.error).toContain('5 minutes');
    });

    it('proceeds with rollback when Redis is null (no Redis injected — skips rate-limiting)', async () => {
      mockRedis = null;
      const svc = createService();
      const result = await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(result.success).toBe(true);
      expect(mockExecuteAction).toHaveBeenCalled();
    });

    it('skips rate limiting and proceeds with rollback when redis.set throws', async () => {
      mockRedis!.set.mockRejectedValue(new Error('Redis connection timeout'));
      const svc = createService();
      const result = await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(mockRedis!.set).toHaveBeenCalledOnce();
      expect(result.success).toBe(true);
      expect(mockExecuteAction).toHaveBeenCalledWith('org-1', 'vercel', 'rollback', { project: 'my-app' });
    });

    it('still writes audit log when rate limiting is bypassed due to Redis failure', async () => {
      mockRedis!.set.mockRejectedValue(new Error('Redis connection timeout'));
      const svc = createService();
      await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(mockAuditWrite).toHaveBeenCalledWith(expect.objectContaining({
        orgId: 'org-1',
        action: 'rollback',
        resourceId: 'my-app',
      }));
    });

    it('still sends Slack notification when rate limiting is bypassed due to Redis failure', async () => {
      mockRedis!.set.mockRejectedValue(new Error('Redis connection timeout'));
      mockGetConfig.mockResolvedValue({ slackChannel: '#ops' });
      const svc = createService();
      await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(mockExecuteAction).toHaveBeenCalledTimes(2);
      const slackCall = mockExecuteAction.mock.calls[1];
      expect(slackCall[1]).toBe('slack');
      expect(slackCall[2]).toBe('send_message');
    });

    it('calls integrationsService.executeAction with vercel rollback', async () => {
      mockRedis!.set.mockResolvedValue('OK');
      const svc = createService();
      await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(mockExecuteAction).toHaveBeenCalledWith('org-1', 'vercel', 'rollback', { project: 'my-app' });
    });

    it('writes audit log entry on rollback attempt', async () => {
      mockRedis!.set.mockResolvedValue('OK');
      const svc = createService();
      await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(mockAuditWrite).toHaveBeenCalledWith(expect.objectContaining({
        orgId: 'org-1',
        actorId: 'user-1',
        action: 'rollback',
        resourceType: 'deploy-safety',
        resourceId: 'my-app',
      }));
    });

    it('returns error message when Vercel rollback fails', async () => {
      mockRedis!.set.mockResolvedValue('OK');
      mockExecuteAction.mockResolvedValue({ success: false, error: 'Deployment not found' });
      const svc = createService();
      const result = await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(result.success).toBe(false);
      expect(result.error).toBe('Deployment not found');
    });

    it('returns default "Rollback failed" when Vercel error is undefined', async () => {
      mockRedis!.set.mockResolvedValue('OK');
      mockExecuteAction.mockResolvedValue({ success: false });
      const svc = createService();
      const result = await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(result.error).toBe('Rollback failed');
    });

    it('sends Slack notification on successful rollback', async () => {
      mockRedis!.set.mockResolvedValue('OK');
      mockGetConfig.mockResolvedValue({ slackChannel: '#ops' });
      const svc = createService();
      await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(mockExecuteAction).toHaveBeenCalledTimes(2);
      const slackCall = mockExecuteAction.mock.calls[1];
      expect(slackCall[1]).toBe('slack');
      expect(slackCall[2]).toBe('send_message');
      expect(slackCall[3].channel).toBe('#ops');
    });

    it('returns success even when Slack notification fails (non-blocking)', async () => {
      mockRedis!.set.mockResolvedValue('OK');
      mockExecuteAction
        .mockResolvedValueOnce({ success: true, data: { deploymentId: 'dpl_1', url: 'https://app.vercel.app', note: 'Rebuilding' } })
        .mockRejectedValueOnce(new Error('Slack API down'));
      const svc = createService();
      const result = await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(result.success).toBe(true);
    });

    it('returns deploymentId, url, and note from Vercel response', async () => {
      mockRedis!.set.mockResolvedValue('OK');
      const svc = createService();
      const result = await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(result.data).toEqual({
        deploymentId: 'dpl_1',
        url: 'https://app.vercel.app',
        note: 'Rebuilding',
      });
    });

    it('returns default values when result.data fields are missing', async () => {
      mockRedis!.set.mockResolvedValue('OK');
      mockExecuteAction.mockResolvedValue({ success: true, data: {} });
      const svc = createService();
      const result = await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(result.data).toEqual({
        deploymentId: '',
        url: '',
        note: 'Rebuild in progress',
      });
    });
  });

  describe('testHealthEndpoint', () => {
    it('delegates to healthCheckService.check with 10s timeout', async () => {
      mockCheck.mockResolvedValue({ healthy: true, statusCode: 200, responseTimeMs: 42 });
      const svc = createService();
      const result = await svc.testHealthEndpoint('https://app.com/health');
      expect(mockCheck).toHaveBeenCalledWith('https://app.com/health', 10_000);
      expect(result.healthy).toBe(true);
    });
  });
});
