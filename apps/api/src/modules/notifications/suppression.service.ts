import { Injectable, Inject } from '@nestjs/common';
import type IORedis from 'ioredis';
import { logger } from '../../common/logger';

@Injectable()
export class SuppressionService {
  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {}

  async isSuppressed(
    orgId: string,
    category: string,
    suppressionKey: string,
    windowMs: number = 3_600_000,
  ): Promise<boolean> {
    if (!this.redis) {
      logger.warn('Redis unavailable — suppression bypassed (allow-all)');
      return false;
    }

    const key = `suppress:${orgId}:${category}:${suppressionKey}`;
    const windowSeconds = Math.ceil(windowMs / 1000);

    try {
      const result = await this.redis.set(key, '1', 'EX', windowSeconds, 'NX');
      return result !== 'OK';
    } catch (error) {
      logger.warn(
        { error: String(error) },
        'Redis suppression check failed — bypassing',
      );
      return false;
    }
  }
}
