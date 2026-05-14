import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ProcessorHeartbeatService } from './processor-heartbeat.service';
import { PROCESSOR_CONFIGS } from './processor-configs';

vi.mock('../../common/logger', () => ({
  logger: { child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) },
}));

describe('ProcessorHeartbeatService', () => {
  let mockRedis: {
    set: ReturnType<typeof vi.fn>;
    mget: ReturnType<typeof vi.fn>;
  };
  let service: ProcessorHeartbeatService;

  beforeEach(() => {
    mockRedis = {
      set: vi.fn().mockResolvedValue('OK'),
      mget: vi.fn().mockResolvedValue([]),
    };
    service = new ProcessorHeartbeatService(mockRedis as never);
  });

  describe('beat', () => {
    it('writes to Redis with correct key format and per-processor TTL', async () => {
      await service.beat('email-delivery');

      expect(mockRedis.set).toHaveBeenCalledWith(
        'processor:heartbeat:email-delivery',
        expect.any(String),
        'PX',
        PROCESSOR_CONFIGS['email-delivery'].heartbeatTtl,
      );
    });

    it('uses default TTL for unknown processor names', async () => {
      await service.beat('unknown-processor');

      expect(mockRedis.set).toHaveBeenCalledWith(
        'processor:heartbeat:unknown-processor',
        expect.any(String),
        'PX',
        4 * 3_600_000,
      );
    });

    it('gracefully handles null Redis (no-op)', async () => {
      const nullService = new ProcessorHeartbeatService(null);

      await expect(nullService.beat('email-delivery')).resolves.toBeUndefined();
    });

    it('catches Redis errors and does not rethrow', async () => {
      mockRedis.set.mockRejectedValue(new Error('connection lost'));

      await expect(service.beat('email-delivery')).resolves.toBeUndefined();
    });
  });

  describe('getHealth', () => {
    it('returns empty object when Redis is null', async () => {
      const nullService = new ProcessorHeartbeatService(null);

      const result = await nullService.getHealth();

      expect(result).toEqual({});
    });

    it('calls redis.mget with all processor keys', async () => {
      const names = Object.keys(PROCESSOR_CONFIGS);
      mockRedis.mget.mockResolvedValue(names.map(() => null));

      await service.getHealth();

      expect(mockRedis.mget).toHaveBeenCalledWith(
        ...names.map(name => `processor:heartbeat:${name}`),
      );
    });

    it('returns stale:false and lastBeat:null when processor has never run', async () => {
      const names = Object.keys(PROCESSOR_CONFIGS);
      mockRedis.mget.mockResolvedValue(names.map(() => null));

      const result = await service.getHealth();

      for (const name of names) {
        expect(result[name].lastBeat).toBeNull();
        expect(result[name].stale).toBe(false);
      }
    });

    it('returns stale:true when lastBeat exceeds staleThreshold', async () => {
      const names = Object.keys(PROCESSOR_CONFIGS);
      const oldTimestamp = (Date.now() - 10 * 3_600_000).toString();
      mockRedis.mget.mockResolvedValue(names.map(() => oldTimestamp));

      const result = await service.getHealth();

      expect(result['email-delivery'].stale).toBe(true);
    });

    it('returns stale:false when lastBeat is within staleThreshold', async () => {
      const names = Object.keys(PROCESSOR_CONFIGS);
      const recentTimestamp = Date.now().toString();
      mockRedis.mget.mockResolvedValue(names.map(() => recentTimestamp));

      const result = await service.getHealth();

      expect(result['email-delivery'].stale).toBe(false);
    });

    it('returns entries for all processors defined in PROCESSOR_CONFIGS', async () => {
      const names = Object.keys(PROCESSOR_CONFIGS);
      mockRedis.mget.mockResolvedValue(names.map(() => null));

      const result = await service.getHealth();

      expect(Object.keys(result)).toEqual(names);
      for (const name of names) {
        expect(result[name].label).toBe(PROCESSOR_CONFIGS[name].label);
      }
    });
  });
});
