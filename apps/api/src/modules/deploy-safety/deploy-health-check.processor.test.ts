import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DeployHealthCheckProcessor, type DeployHealthCheckJob } from './deploy-health-check.processor';
import { HealthCheckService } from './health-check.service';
import { PackSettingsService } from '../packs/pack-settings.service';
import { IntegrationsService } from '../integrations/integrations.service';
import type { Queue } from 'bullmq';

vi.mock('../../common/logger', () => ({
  logger: {
    child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
  },
}));

vi.mock('../../common/app-config', () => ({
  appConfig: { frontendUrl: 'https://app.tinyops.cc' },
}));

describe('DeployHealthCheckProcessor', () => {
  let processor: DeployHealthCheckProcessor;
  let mockHealthCheckService: { check: ReturnType<typeof vi.fn> };
  let mockPackSettingsService: { getConfig: ReturnType<typeof vi.fn> };
  let mockIntegrationsService: { executeAction: ReturnType<typeof vi.fn> };
  let mockHealthQueue: { add: ReturnType<typeof vi.fn> };

  const makeJob = (overrides: Partial<DeployHealthCheckJob> = {}): { data: DeployHealthCheckJob; id: string } => ({
    id: 'job-123',
    data: {
      orgId: 'org-1',
      ruleId: 'rule-1',
      executionId: 'exec-1',
      healthUrl: 'https://api.example.com/health',
      deployCommit: 'abc123',
      deployAuthor: 'john@example.com',
      repo: 'org/repo',
      slackChannel: '#deploys',
      attempt: 1,
      maxAttempts: 3,
      ...overrides,
    },
  });

  beforeEach(() => {
    mockHealthCheckService = {
      check: vi.fn().mockResolvedValue({ healthy: true, statusCode: 200, responseTimeMs: 50 }),
    };

    mockPackSettingsService = {
      getConfig: vi.fn().mockResolvedValue({ healthUrl: 'https://api.example.com/health' }),
    };

    mockIntegrationsService = {
      executeAction: vi.fn().mockResolvedValue(undefined),
    };

    mockHealthQueue = {
      add: vi.fn().mockResolvedValue(undefined),
    };

    processor = new DeployHealthCheckProcessor(
      mockHealthCheckService as never,
      mockPackSettingsService as never,
      mockIntegrationsService as never,
      mockHealthQueue as never,
    );
  });

  describe('process()', () => {
    it('skips check when health URL removed from config', async () => {
      mockPackSettingsService.getConfig.mockResolvedValueOnce({ healthUrl: null });

      await processor.process(makeJob() as never);

      expect(mockHealthCheckService.check).not.toHaveBeenCalled();
    });

    it('calls health check service with job health URL', async () => {
      await processor.process(makeJob() as never);

      expect(mockHealthCheckService.check).toHaveBeenCalledWith('https://api.example.com/health');
    });

    it('completes successfully when health check passes', async () => {
      mockHealthCheckService.check.mockResolvedValueOnce({
        healthy: true,
        statusCode: 200,
        responseTimeMs: 50,
      });

      await processor.process(makeJob() as never);

      expect(mockHealthQueue.add).not.toHaveBeenCalled();
      expect(mockIntegrationsService.executeAction).not.toHaveBeenCalled();
    });

    it('schedules retry when health check fails and attempts remain', async () => {
      mockHealthCheckService.check.mockResolvedValueOnce({
        healthy: false,
        statusCode: 503,
        responseTimeMs: 100,
      });

      await processor.process(makeJob({ attempt: 1, maxAttempts: 3 }) as never);

      expect(mockHealthQueue.add).toHaveBeenCalledWith(
        'check',
        expect.objectContaining({
          orgId: 'org-1',
          attempt: 2,
        }),
        expect.objectContaining({
          delay: 60_000,
        }),
      );
    });

    it('does not send alert when retries remain', async () => {
      mockHealthCheckService.check.mockResolvedValueOnce({
        healthy: false,
        statusCode: 500,
        responseTimeMs: 200,
      });

      await processor.process(makeJob({ attempt: 1, maxAttempts: 3 }) as never);

      expect(mockIntegrationsService.executeAction).not.toHaveBeenCalled();
    });

    it('sends Slack alert when all attempts exhausted', async () => {
      mockHealthCheckService.check.mockResolvedValueOnce({
        healthy: false,
        statusCode: 500,
        responseTimeMs: 150,
      });

      await processor.process(makeJob({ attempt: 3, maxAttempts: 3 }) as never);

      expect(mockIntegrationsService.executeAction).toHaveBeenCalledWith(
        'org-1',
        'slack',
        'send_message',
        expect.objectContaining({
          channel: '#deploys',
          message: expect.stringContaining('Health check failed'),
        }),
      );
    });

    it('includes commit and author in alert message', async () => {
      mockHealthCheckService.check.mockResolvedValueOnce({
        healthy: false,
        statusCode: 500,
        responseTimeMs: 150,
      });

      await processor.process(makeJob({ attempt: 3, maxAttempts: 3, deployCommit: 'abc123', deployAuthor: 'john@example.com' }) as never);

      expect(mockIntegrationsService.executeAction).toHaveBeenCalledWith(
        'org-1',
        'slack',
        'send_message',
        expect.objectContaining({
          message: expect.stringMatching(/abc123.*john@example.com/s),
        }),
      );
    });

    it('includes status code in alert message', async () => {
      mockHealthCheckService.check.mockResolvedValueOnce({
        healthy: false,
        statusCode: 502,
        responseTimeMs: 150,
      });

      await processor.process(makeJob({ attempt: 3, maxAttempts: 3 }) as never);

      expect(mockIntegrationsService.executeAction).toHaveBeenCalledWith(
        'org-1',
        'slack',
        'send_message',
        expect.objectContaining({
          message: expect.stringContaining('502'),
        }),
      );
    });

    it('includes error message in alert when present', async () => {
      mockHealthCheckService.check.mockResolvedValueOnce({
        healthy: false,
        statusCode: null,
        responseTimeMs: 0,
        error: 'Connection timeout',
      });

      await processor.process(makeJob({ attempt: 3, maxAttempts: 3 }) as never);

      expect(mockIntegrationsService.executeAction).toHaveBeenCalledWith(
        'org-1',
        'slack',
        'send_message',
        expect.objectContaining({
          message: expect.stringContaining('Connection timeout'),
        }),
      );
    });

    it('includes dashboard link in alert message', async () => {
      mockHealthCheckService.check.mockResolvedValueOnce({
        healthy: false,
        statusCode: 500,
        responseTimeMs: 150,
      });

      await processor.process(makeJob({ attempt: 3, maxAttempts: 3 }) as never);

      expect(mockIntegrationsService.executeAction).toHaveBeenCalledWith(
        'org-1',
        'slack',
        'send_message',
        expect.objectContaining({
          message: expect.stringContaining('https://app.tinyops.cc/dashboard/deploy-safety'),
        }),
      );
    });

    it('does not send alert when no Slack channel configured', async () => {
      mockHealthCheckService.check.mockResolvedValueOnce({
        healthy: false,
        statusCode: 500,
        responseTimeMs: 150,
      });

      await processor.process(makeJob({ attempt: 3, maxAttempts: 3, slackChannel: '' }) as never);

      expect(mockIntegrationsService.executeAction).not.toHaveBeenCalled();
    });

    it('continues gracefully when Slack alert fails', async () => {
      mockHealthCheckService.check.mockResolvedValueOnce({
        healthy: false,
        statusCode: 500,
        responseTimeMs: 150,
      });
      mockIntegrationsService.executeAction.mockRejectedValueOnce(new Error('Slack error'));

      await expect(processor.process(makeJob({ attempt: 3, maxAttempts: 3 }) as never)).resolves.toBeUndefined();
    });

    it('sets jobId with timestamp for retry', async () => {
      mockHealthCheckService.check.mockResolvedValueOnce({
        healthy: false,
        statusCode: 503,
        responseTimeMs: 100,
      });

      await processor.process(makeJob() as never);

      expect(mockHealthQueue.add).toHaveBeenCalledWith(
        'check',
        expect.any(Object),
        expect.objectContaining({
          jobId: expect.stringMatching(/^health:org-1:\d+$/),
        }),
      );
    });

    it('preserves all job data in retry except attempt', async () => {
      mockHealthCheckService.check.mockResolvedValueOnce({
        healthy: false,
        statusCode: 503,
        responseTimeMs: 100,
      });

      await processor.process(makeJob({
        ruleId: 'rule-123',
        executionId: 'exec-456',
        deployCommit: 'def789',
      }) as never);

      expect(mockHealthQueue.add).toHaveBeenCalledWith(
        'check',
        expect.objectContaining({
          ruleId: 'rule-123',
          executionId: 'exec-456',
          deployCommit: 'def789',
          attempt: 2,
        }),
        expect.any(Object),
      );
    });

    it('uses 60 second delay for retries', async () => {
      mockHealthCheckService.check.mockResolvedValueOnce({
        healthy: false,
        statusCode: 503,
        responseTimeMs: 100,
      });

      await processor.process(makeJob() as never);

      expect(mockHealthQueue.add).toHaveBeenCalledWith(
        'check',
        expect.any(Object),
        expect.objectContaining({
          delay: 60_000,
        }),
      );
    });

    it('includes removeOnComplete and removeOnFail in job options', async () => {
      mockHealthCheckService.check.mockResolvedValueOnce({
        healthy: false,
        statusCode: 503,
        responseTimeMs: 100,
      });

      await processor.process(makeJob() as never);

      expect(mockHealthQueue.add).toHaveBeenCalledWith(
        'check',
        expect.any(Object),
        expect.objectContaining({
          removeOnComplete: { count: 200 },
          removeOnFail: { count: 500 },
        }),
      );
    });
  });
});
