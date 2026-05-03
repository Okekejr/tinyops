import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DeploySafetyController } from './deploy-safety.controller';
import { AppException } from '../../common/app-exception';

const mockDeploySafetyService = {
  testHealthEndpoint: vi.fn().mockResolvedValue({ healthy: true, statusCode: 200, responseTimeMs: 50 }),
  updatePackConfig: vi.fn().mockResolvedValue(undefined),
  triggerRollback: vi.fn().mockResolvedValue({ success: true }),
  getPackConfig: vi.fn().mockResolvedValue({}),
};

const mockIntegrationsService = {
  fetchData: vi.fn(),
};

const mockReq = { user: { orgId: 'org-1', userId: 'user-1' } } as never;

describe('DeploySafetyController', () => {
  let controller: DeploySafetyController;

  beforeEach(() => {
    vi.clearAllMocks();
    controller = new DeploySafetyController(
      mockDeploySafetyService as never,
      mockIntegrationsService as never,
    );
  });

  describe('testHealth', () => {
    it('accepts valid HTTPS URL', async () => {
      await controller.testHealth(mockReq, { url: 'https://example.com/health' });
      expect(mockDeploySafetyService.testHealthEndpoint).toHaveBeenCalledWith('https://example.com/health');
    });

    it('rejects empty body', async () => {
      await expect(controller.testHealth(mockReq, {} as never)).rejects.toThrow(AppException);
    });

    it('rejects http:// URL', async () => {
      await expect(controller.testHealth(mockReq, { url: 'http://example.com' })).rejects.toThrow(AppException);
    });

    it('rejects non-URL string', async () => {
      await expect(controller.testHealth(mockReq, { url: 'not-a-url' })).rejects.toThrow(AppException);
    });

    it('returns field-level error', async () => {
      try {
        await controller.testHealth(mockReq, {} as never);
      } catch (e) {
        const err = e as AppException;
        expect(err.errorDetails).toHaveProperty('fields');
      }
    });
  });

  describe('triggerRollback', () => {
    it('accepts valid project name', async () => {
      await controller.triggerRollback(mockReq, { project: 'my-project' });
      expect(mockDeploySafetyService.triggerRollback).toHaveBeenCalledWith('org-1', 'my-project', 'user-1');
    });

    it('rejects invalid project name', async () => {
      await expect(controller.triggerRollback(mockReq, { project: 'bad project!' })).rejects.toThrow(AppException);
    });
  });

  describe('updateConfig', () => {
    it('accepts valid config', async () => {
      await controller.updateConfig(mockReq, { deployBranch: 'main' });
      expect(mockDeploySafetyService.updatePackConfig).toHaveBeenCalled();
    });

    it('strips unknown fields', async () => {
      await controller.updateConfig(mockReq, { deployBranch: 'main', malicious: 'value' });
      const passedConfig = mockDeploySafetyService.updatePackConfig.mock.calls[0][1];
      expect(passedConfig).not.toHaveProperty('malicious');
    });
  });
});
