import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DEPLOY_SAFETY_PACK_ID } from '@tinyops/shared';

vi.mock('@nestjs/common', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, Injectable: () => () => {} };
});
vi.mock('@nestjs/event-emitter', () => ({ OnEvent: () => () => () => {}, EventEmitter2: class {} }));
vi.mock('@nestjs/bullmq', () => ({ InjectQueue: () => () => {} }));
vi.mock('ioredis', () => ({ default: class {} }));

const mockGetConfig = vi.fn();
const mockUpdateConfig = vi.fn();
const mockValidateUrl = vi.fn();
const mockCheck = vi.fn();
const mockExecuteAction = vi.fn();
const mockNotify = vi.fn().mockResolvedValue(undefined);
const mockResolveRecipients = vi.fn().mockResolvedValue(['user-1']);
const mockAuditWrite = vi.fn();
const mockQueueAdd = vi.fn();
const mockEventEmitter = { emit: vi.fn() };
let mockRedis: { set: ReturnType<typeof vi.fn>; get: ReturnType<typeof vi.fn>; pttl: ReturnType<typeof vi.fn> } | null;

let DeploySafetyService: typeof import('./deploy-safety.service').DeploySafetyService;

function createService() {
  return new DeploySafetyService(
    { getConfig: mockGetConfig, updateConfig: mockUpdateConfig } as never,
    { validateUrl: mockValidateUrl, check: mockCheck } as never,
    { executeAction: mockExecuteAction } as never,
    { notify: mockNotify } as never,
    { resolve: mockResolveRecipients } as never,
    { write: mockAuditWrite } as never,
    { add: mockQueueAdd, getJobCounts: vi.fn().mockResolvedValue({ waiting: 0, delayed: 0 }) } as never,
    mockRedis as never,
    mockEventEmitter as never,
  );
}

beforeEach(async () => {
  vi.clearAllMocks();
  mockRedis = { set: vi.fn().mockResolvedValue('OK'), get: vi.fn().mockResolvedValue(null), pttl: vi.fn().mockResolvedValue(-1) };
  const mod = await import('./deploy-safety.service');
  DeploySafetyService = mod.DeploySafetyService;
  mockGetConfig.mockResolvedValue({});
  mockUpdateConfig.mockImplementation((_orgId: string, _packId: string, cfg: unknown) => Promise.resolve(cfg));
  mockExecuteAction.mockResolvedValue({ success: true, data: { deploymentId: 'dpl_1', url: 'https://app.vercel.app', note: 'Rebuilding' } });
  mockNotify.mockResolvedValue(undefined);
  mockResolveRecipients.mockResolvedValue(['user-1']);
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
      expect(jobData.slackChannel).toBe('deploys');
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

    it('rejects slackChannel containing invalid characters', async () => {
      const svc = createService();
      await expect(svc.updatePackConfig('org-1', { slackChannel: 'has spaces' } as never)).rejects.toThrow('Slack channel names can only contain');
    });

    it('normalizes slackChannel by stripping # prefix', async () => {
      const svc = createService();
      const result = await svc.updatePackConfig('org-1', { slackChannel: '#ops-alerts' });
      expect(result.slackChannel).toBe('ops-alerts');
    });

    it('accepts slackChannel with dots', async () => {
      const svc = createService();
      const result = await svc.updatePackConfig('org-1', { slackChannel: 'team.ops' });
      expect(result.slackChannel).toBe('team.ops');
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
      mockRedis!.pttl.mockResolvedValue(180_000);
      const svc = createService();
      const result = await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(result.success).toBe(false);
      expect(result.error).toContain('5 minutes');
    });

    it('proceeds with rollback when Redis is null (uses in-memory fallback)', async () => {
      mockRedis = null;
      const svc = createService();
      const result = await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(result.success).toBe(true);
      expect(mockExecuteAction).toHaveBeenCalled();
    });

    it('uses in-memory fallback when redis.set throws', async () => {
      mockRedis!.set.mockRejectedValue(new Error('Redis connection timeout'));
      const svc = createService();
      const result = await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(result.success).toBe(true);
      expect(mockExecuteAction).toHaveBeenCalledWith('org-1', 'vercel', 'rollback', { project: 'my-app' });
    });

    it('writes audit log with rateLimitMode memory-fallback when Redis fails', async () => {
      mockRedis!.set.mockRejectedValue(new Error('Redis connection timeout'));
      const svc = createService();
      await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(mockAuditWrite).toHaveBeenCalledWith(expect.objectContaining({
        orgId: 'org-1',
        action: 'rollback',
        resourceId: 'my-app',
        metadata: expect.objectContaining({ rateLimitMode: 'memory-fallback' }),
      }));
    });

    it('sends Slack notification when rollback succeeds via fallback', async () => {
      mockRedis!.set.mockRejectedValue(new Error('Redis connection timeout'));
      mockGetConfig.mockResolvedValue({ slackChannel: '#ops' });
      const svc = createService();
      await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(mockExecuteAction).toHaveBeenCalledTimes(2);
      const slackCall = mockExecuteAction.mock.calls[1];
      expect(slackCall[1]).toBe('slack');
      expect(slackCall[2]).toBe('send_message');
    });

    it('denies rollback via in-memory fallback when Redis is down and org rolled back within 5 minutes', async () => {
      mockRedis!.set.mockRejectedValue(new Error('Redis connection timeout'));
      const svc = createService();
      const first = await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(first.success).toBe(true);

      const second = await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(second.success).toBe(false);
      expect(second.code).toBe('ROLLBACK_COOLDOWN');
      expect(second.retryAfterSeconds).toBeGreaterThan(0);
      expect(second.retryAfterSeconds).toBeLessThanOrEqual(300);
    });

    it('allows rollback via fallback after cooldown expires', async () => {
      vi.useFakeTimers();
      mockRedis!.set.mockRejectedValue(new Error('Redis connection timeout'));
      const svc = createService();

      const first = await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(first.success).toBe(true);

      vi.advanceTimersByTime(301_000);

      const second = await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(second.success).toBe(true);

      vi.useRealTimers();
    });

    it('returns retryAfterSeconds from Redis PTTL when rate-limited via Redis', async () => {
      mockRedis!.set.mockResolvedValue(null);
      mockRedis!.pttl.mockResolvedValue(180_000);
      const svc = createService();
      const result = await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(result.success).toBe(false);
      expect(result.retryAfterSeconds).toBe(180);
    });

    it('returns conservative full-cooldown retryAfterSeconds when redis.pttl throws', async () => {
      mockRedis!.set.mockResolvedValue(null);
      mockRedis!.pttl.mockRejectedValue(new Error('Redis error'));
      const svc = createService();
      const result = await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(result.success).toBe(false);
      expect(result.retryAfterSeconds).toBe(300);
      expect(mockExecuteAction).not.toHaveBeenCalled();
    });

    it('returns code: ROLLBACK_COOLDOWN on rate-limit denial via Redis', async () => {
      mockRedis!.set.mockResolvedValue(null);
      mockRedis!.pttl.mockResolvedValue(200_000);
      const svc = createService();
      const result = await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(result.code).toBe('ROLLBACK_COOLDOWN');
    });

    it('returns code: ROLLBACK_COOLDOWN on rate-limit denial via fallback', async () => {
      mockRedis!.set.mockRejectedValue(new Error('Redis down'));
      const svc = createService();
      await svc.triggerRollback('org-1', 'my-app', 'user-1');
      const second = await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(second.code).toBe('ROLLBACK_COOLDOWN');
    });

    it('emits system.degraded event when entering fallback mode', async () => {
      mockRedis!.set.mockRejectedValue(new Error('Redis down'));
      const svc = createService();
      await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(mockEventEmitter.emit).toHaveBeenCalledWith('system.degraded', expect.objectContaining({
        orgId: 'org-1',
        type: 'deploy-safety-rate-limiter-degraded',
      }));
    });

    it('throttles system.degraded emission to once per 60s per org', async () => {
      mockRedis!.set.mockRejectedValue(new Error('Redis down'));
      const svc = createService();
      await svc.triggerRollback('org-1', 'my-app', 'user-1');
      await svc.triggerRollback('org-1', 'my-app', 'user-1');
      const degradedCalls = mockEventEmitter.emit.mock.calls.filter(
        (c: unknown[]) => c[0] === 'system.degraded',
      );
      expect(degradedCalls).toHaveLength(1);
    });

    it('emits system.recovered event after 60s of successful Redis (hysteresis)', async () => {
      vi.useFakeTimers();
      mockRedis!.set.mockRejectedValue(new Error('Redis down'));
      const svc = createService();
      await svc.triggerRollback('org-1', 'my-app', 'user-1');

      mockRedis!.set.mockResolvedValue('OK');
      vi.advanceTimersByTime(301_000);
      await svc.triggerRollback('org-2', 'my-app', 'user-1');

      vi.advanceTimersByTime(61_000);
      await svc.triggerRollback('org-3', 'my-app', 'user-1');

      expect(mockEventEmitter.emit).toHaveBeenCalledWith('system.recovered', expect.objectContaining({
        type: 'deploy-safety-rate-limiter-recovered',
      }));
      vi.useRealTimers();
    });

    it('does not emit system.recovered before hysteresis period completes', async () => {
      vi.useFakeTimers();
      mockRedis!.set.mockRejectedValue(new Error('Redis down'));
      const svc = createService();
      await svc.triggerRollback('org-1', 'my-app', 'user-1');

      mockRedis!.set.mockResolvedValue('OK');
      vi.advanceTimersByTime(301_000);
      await svc.triggerRollback('org-2', 'my-app', 'user-1');

      vi.advanceTimersByTime(30_000);
      await svc.triggerRollback('org-3', 'my-app', 'user-1');

      const recoveredCalls = mockEventEmitter.emit.mock.calls.filter(
        (c: unknown[]) => c[0] === 'system.recovered',
      );
      expect(recoveredCalls).toHaveLength(0);
      vi.useRealTimers();
    });

    it('includes rateLimitMode redis in audit log metadata on normal path', async () => {
      mockRedis!.set.mockResolvedValue('OK');
      const svc = createService();
      await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(mockAuditWrite).toHaveBeenCalledWith(expect.objectContaining({
        metadata: expect.objectContaining({ rateLimitMode: 'redis' }),
      }));
    });

    it('evicts oldest entry when fallback map exceeds 1000 entries', async () => {
      mockRedis = null;
      const svc = createService();
      for (let i = 0; i < 1001; i++) {
        mockExecuteAction.mockResolvedValue({ success: true, data: {} });
        await svc.triggerRollback(`org-${i}`, 'my-app', 'user-1');
      }
      // org-0 should have been evicted — a new rollback for it should succeed
      const result = await svc.triggerRollback('org-0', 'my-app', 'user-1');
      expect(result.success).toBe(true);
    });

    it('dual-writes timestamp to fallback map on successful Redis lock', async () => {
      mockRedis!.set.mockResolvedValue('OK');
      const svc = createService();
      await svc.triggerRollback('org-1', 'my-app', 'user-1');

      // Force fallback to verify the timestamp was written
      mockRedis!.set.mockRejectedValue(new Error('Redis down'));
      const second = await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(second.success).toBe(false);
      expect(second.code).toBe('ROLLBACK_COOLDOWN');
    });

    it('fallback provides conservative retryAfterSeconds (remaining cooldown time)', async () => {
      vi.useFakeTimers();
      mockRedis!.set.mockRejectedValue(new Error('Redis down'));
      const svc = createService();
      await svc.triggerRollback('org-1', 'my-app', 'user-1');

      vi.advanceTimersByTime(120_000);
      const result = await svc.triggerRollback('org-1', 'my-app', 'user-1');
      expect(result.retryAfterSeconds).toBe(180);
      vi.useRealTimers();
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
