import { Injectable, Inject } from '@nestjs/common';
import type IORedis from 'ioredis';
import { PROCESSOR_CONFIGS } from './processor-configs';
import { logger } from '../../common/logger';

const log = logger.child({ service: 'ProcessorHeartbeat' });

@Injectable()
export class ProcessorHeartbeatService {
  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {}

  async beat(processorName: string): Promise<void> {
    if (!this.redis) return;
    const ttl = PROCESSOR_CONFIGS[processorName]?.heartbeatTtl ?? 4 * 3_600_000;
    try {
      await this.redis.set(
        `processor:heartbeat:${processorName}`,
        Date.now().toString(),
        'PX',
        ttl,
      );
    } catch (err) {
      log.warn({ err, processorName }, 'Heartbeat write failed — processor continues normally');
    }
  }

  async getHealth(): Promise<Record<string, { lastBeat: number | null; stale: boolean; label: string }>> {
    if (!this.redis) return {};
    const names = Object.keys(PROCESSOR_CONFIGS);
    const keys = names.map(name => `processor:heartbeat:${name}`);
    let values: (string | null)[];
    try {
      values = await this.redis.mget(...keys);
    } catch (err) {
      log.warn({ err }, 'Heartbeat health check failed — returning empty');
      return {};
    }
    const result: Record<string, { lastBeat: number | null; stale: boolean; label: string }> = {};
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      const config = PROCESSOR_CONFIGS[name];
      const val = values[i];
      const lastBeat = val ? parseInt(val, 10) : null;
      const stale = lastBeat !== null
        ? Date.now() - lastBeat > config.staleThreshold
        : false;
      result[name] = { lastBeat, stale, label: config.label };
    }
    return result;
  }

  async incrementDeliveryLogFailures(orgId: string): Promise<void> {
    if (!this.redis) return;
    const key = `metrics:delivery-log-failures:${orgId}`;
    await this.redis.incr(key).catch(() => void 0);
    await this.redis.expire(key, 86400).catch(() => void 0);
  }

  async getDeliveryLogFailures(orgId: string): Promise<number> {
    if (!this.redis) return 0;
    const val = await this.redis.get(`metrics:delivery-log-failures:${orgId}`).catch(() => null);
    if (!val) return 0;
    const parsed = parseInt(val, 10);
    return Number.isNaN(parsed) ? 0 : Math.min(parsed, 100_000);
  }

  async markDeliveryLogHealthy(orgId: string): Promise<void> {
    if (!this.redis) return;
    await this.redis.set(
      `metrics:delivery-log-last-success:${orgId}`,
      Date.now().toString(),
      'EX',
      86400,
    ).catch(() => void 0);
  }

  async getDeliveryLogLastSuccess(orgId: string): Promise<number | null> {
    if (!this.redis) return null;
    const val = await this.redis.get(`metrics:delivery-log-last-success:${orgId}`).catch(() => null);
    if (!val) return null;
    const parsed = parseInt(val, 10);
    return Number.isNaN(parsed) ? null : parsed;
  }
}
