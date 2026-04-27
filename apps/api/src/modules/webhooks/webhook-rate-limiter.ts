import { Injectable, Inject } from '@nestjs/common';
import type IORedis from 'ioredis';

const RATE_LIMIT_SCRIPT = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return current
`;

@Injectable()
export class WebhookRateLimiter {
  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {}

  async checkLimit(
    ruleId: string,
    maxPerMinute: number = 60,
  ): Promise<{
    allowed: boolean;
    remaining: number;
    retryAfterSeconds: number;
  }> {
    if (!this.redis) {
      return { allowed: true, remaining: maxPerMinute, retryAfterSeconds: 0 };
    }

    const key = `webhook:rate:${ruleId}`;
    const ttlMs = 60_000;

    const current = (await this.redis.eval(
      RATE_LIMIT_SCRIPT,
      1,
      key,
      ttlMs.toString(),
    )) as number;

    const allowed = current <= maxPerMinute;
    const remaining = Math.max(0, maxPerMinute - current);

    let retryAfterSeconds = 0;
    if (!allowed) {
      const ttl = await this.redis.pttl(key);
      retryAfterSeconds = Math.ceil(Math.max(0, ttl) / 1000);
    }

    return { allowed, remaining, retryAfterSeconds };
  }
}
