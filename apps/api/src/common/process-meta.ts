import { logger } from './logger';

export const processMeta = {
  startedAt: new Date().toISOString(),
  restartCount: 0,
};

export async function initProcessMeta(redis: import('ioredis').default | null): Promise<void> {
  if (!redis) return;
  try {
    const result = await Promise.race([
      (async () => {
        const count = await redis.incr('process:restarts:24h');
        if (count === 1) await redis.expire('process:restarts:24h', 86400);
        return count;
      })(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Redis timeout')), 2000)),
    ]);
    const count = result as number;
    processMeta.restartCount = count - 1;
  } catch (err) {
    logger.warn({ err }, 'Failed to read restart count from Redis, defaulting to 0');
    processMeta.restartCount = 0;
  }
}
