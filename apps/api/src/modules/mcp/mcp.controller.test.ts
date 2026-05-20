import { describe, it, expect, vi, beforeEach } from 'vitest';
import { McpController } from './mcp.controller';
import { AppException } from '../../common/app-exception';
import { HttpStatus } from '@nestjs/common';

const mockMcpService = {
  listRules: vi.fn().mockResolvedValue([]),
  getRule: vi.fn().mockResolvedValue({}),
  createRule: vi.fn().mockResolvedValue({ id: '11111111-1111-1111-1111-111111111111' }),
  updateRule: vi.fn().mockResolvedValue({}),
  promoteRule: vi.fn().mockResolvedValue({}),
  setRuleMode: vi.fn().mockResolvedValue({}),
  validateRule: vi.fn().mockResolvedValue({ valid: true }),
  testRule: vi.fn().mockResolvedValue({ passed: true }),
  generateDeleteToken: vi.fn().mockResolvedValue({ token: 'tok-123' }),
  executeDelete: vi.fn().mockResolvedValue({ deleted: true }),
  listExecutions: vi.fn().mockResolvedValue([]),
  getExecution: vi.fn().mockResolvedValue({}),
  getUsage: vi.fn().mockResolvedValue({}),
  getProviders: vi.fn().mockResolvedValue([]),
  getPlanLimits: vi.fn().mockResolvedValue({}),
};

function createReq(scope = 'write', orgId = 'org-1') {
  return {
    apiKey: { id: 'key-1', orgId, scope, rateLimit: null },
    user: { userId: 'user-1', orgId, orgRole: 'owner' },
  } as never;
}

describe('McpController', () => {
  let controller: McpController;

  beforeEach(() => {
    vi.clearAllMocks();
    controller = new McpController(mockMcpService as never);
  });

  describe('requireScope', () => {
    it('allows write-scoped key to access write endpoints', async () => {
      const req = createReq('write');
      await expect(controller.createRule(req, { yaml: 'test' })).resolves.not.toThrow();
      expect(mockMcpService.createRule).toHaveBeenCalled();
    });

    it('allows admin-scoped key to access write endpoints', async () => {
      const req = createReq('admin');
      await expect(controller.createRule(req, { yaml: 'test' })).resolves.not.toThrow();
      expect(mockMcpService.createRule).toHaveBeenCalled();
    });

    it('denies read-scoped key from write endpoints (throws SCOPE_INSUFFICIENT)', async () => {
      const req = createReq('read');
      await expect(controller.createRule(req, { yaml: 'test' })).rejects.toThrow(AppException);
      expect(mockMcpService.createRule).not.toHaveBeenCalled();
    });

    it('denies unknown scope (defaults to 0, treated as read)', async () => {
      const req = createReq('invalid');
      await expect(controller.createRule(req, { yaml: 'test' })).rejects.toThrow(AppException);
      expect(mockMcpService.createRule).not.toHaveBeenCalled();
    });

    it('throws FORBIDDEN status with non-recoverable flag', async () => {
      const req = createReq('read');
      try {
        await controller.createRule(req, { yaml: 'test' });
        expect.fail('Expected AppException to be thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(AppException);
        const appErr = err as AppException;
        expect(appErr.code).toBe('SCOPE_INSUFFICIENT');
        expect(appErr.getStatus()).toBe(HttpStatus.FORBIDDEN);
        expect(appErr.recoverable).toBe(false);
      }
    });
  });

  describe('route delegation — write endpoints (all enforce scope)', () => {
    it('createRule calls requireScope("write") then delegates to service', async () => {
      const readReq = createReq('read');
      await expect(controller.createRule(readReq, { yaml: 'test' })).rejects.toThrow(AppException);

      const writeReq = createReq('write');
      await controller.createRule(writeReq, { yaml: 'test' });
      expect(mockMcpService.createRule).toHaveBeenCalledWith('org-1', 'key-1', 'test');
    });

    it('updateRule calls requireScope("write") before delegating', async () => {
      const readReq = createReq('read');
      await expect(controller.updateRule(readReq, '11111111-1111-1111-1111-111111111111', { yaml: 'updated' })).rejects.toThrow(AppException);

      const writeReq = createReq('write');
      await controller.updateRule(writeReq, '11111111-1111-1111-1111-111111111111', { yaml: 'updated' });
      expect(mockMcpService.updateRule).toHaveBeenCalledWith('org-1', '11111111-1111-1111-1111-111111111111', 'updated');
    });

    it('promoteRule calls requireScope("write") before delegating', async () => {
      const readReq = createReq('read');
      await expect(controller.promoteRule(readReq, '11111111-1111-1111-1111-111111111111')).rejects.toThrow(AppException);

      const writeReq = createReq('write');
      await controller.promoteRule(writeReq, '11111111-1111-1111-1111-111111111111');
      expect(mockMcpService.promoteRule).toHaveBeenCalledWith('org-1', '11111111-1111-1111-1111-111111111111');
    });

    it('setRuleMode calls requireScope("write") before delegating', async () => {
      const readReq = createReq('read');
      await expect(controller.setRuleMode(readReq, '11111111-1111-1111-1111-111111111111', { mode: 'live' })).rejects.toThrow(AppException);

      const writeReq = createReq('write');
      await controller.setRuleMode(writeReq, '11111111-1111-1111-1111-111111111111', { mode: 'live' });
      expect(mockMcpService.setRuleMode).toHaveBeenCalledWith('org-1', '11111111-1111-1111-1111-111111111111', 'live');
    });

    it('deleteConfirm calls requireScope("write")', async () => {
      const readReq = createReq('read');
      await expect(controller.deleteConfirm(readReq, { ruleId: '11111111-1111-1111-1111-111111111111' })).rejects.toThrow(AppException);

      const writeReq = createReq('write');
      await controller.deleteConfirm(writeReq, { ruleId: '11111111-1111-1111-1111-111111111111' });
      expect(mockMcpService.generateDeleteToken).toHaveBeenCalledWith('org-1', '11111111-1111-1111-1111-111111111111');
    });

    it('deleteRule calls requireScope("write") and passes ruleId + confirmationToken to service', async () => {
      const readReq = createReq('read');
      await expect(controller.deleteRule(readReq, { ruleId: '11111111-1111-1111-1111-111111111111', confirmationToken: 'tok-abc' })).rejects.toThrow(AppException);

      const writeReq = createReq('write');
      await controller.deleteRule(writeReq, { ruleId: '11111111-1111-1111-1111-111111111111', confirmationToken: 'tok-abc' });
      expect(mockMcpService.executeDelete).toHaveBeenCalledWith('org-1', '11111111-1111-1111-1111-111111111111', 'tok-abc');
    });
  });

  describe('route delegation — read endpoints', () => {
    it('listRules passes orgId and query to service without scope check', async () => {
      const req = createReq('read');
      await controller.listRules(req, { page: '2', mode: 'live' });
      expect(mockMcpService.listRules).toHaveBeenCalledWith('org-1', { page: '2', mode: 'live' });
    });

    it('getUsage passes orgId and apiKeyId to service', async () => {
      const req = createReq('read');
      await controller.getUsage(req);
      expect(mockMcpService.getUsage).toHaveBeenCalledWith('org-1', 'key-1');
    });
  });

  describe('route delegation — write-scoped endpoints (validateRule, testRule)', () => {
    it('validateRule requires write scope and delegates to service', async () => {
      const readReq = createReq('read');
      await expect(controller.validateRule(readReq, { yaml: 'test' })).rejects.toThrow(AppException);

      const writeReq = createReq('write');
      await controller.validateRule(writeReq, { yaml: 'test' });
      expect(mockMcpService.validateRule).toHaveBeenCalledWith('test');
    });

    it('testRule requires write scope and delegates to service', async () => {
      const readReq = createReq('read');
      await expect(controller.testRule(readReq, '11111111-1111-1111-1111-111111111111')).rejects.toThrow(AppException);

      const writeReq = createReq('write');
      await controller.testRule(writeReq, '11111111-1111-1111-1111-111111111111');
      expect(mockMcpService.testRule).toHaveBeenCalled();
    });

    it('testRule passes orgId to service when scope is sufficient', async () => {
      const req = createReq('write', 'org-custom');
      await controller.testRule(req, '22222222-2222-2222-2222-222222222222');
      expect(mockMcpService.testRule).toHaveBeenCalledWith('org-custom', expect.any(String));
    });
  });
});
