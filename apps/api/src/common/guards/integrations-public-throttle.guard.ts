import {
  Injectable,
  Inject,
  CanActivate,
  ExecutionContext,
  HttpStatus,
} from '@nestjs/common';
import type IORedis from 'ioredis';
import type { Request } from 'express';
import { AppException } from '../app-exception';
import { ErrorCode } from '@tinyops/shared';
import { logger } from '../logger';
import { BoundedMap } from '../bounded-map';
import { CACHE_NAMES } from '../cache-names';

const WINDOW_S = 60;
const MAX_HITS = 60;

const INCR_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return count
`;

const log = logger.child({ guard: 'IntegrationsPublicThrottle' });

@Injectable()
export class IntegrationsPublicThrottleGuard implements CanActivate {
  private readonly fallbackHits = new BoundedMap<string, { count: number; resetAt: number }>({
    maxSize: 500,
    ttlMs: Math.ceil(WINDOW_S * 1000 * 1.5),
    mode: 'count',
    name: CACHE_NAMES.THROTTLE_INTEGRATIONS_PUBLIC,
  });

  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const ip = request.ip ?? request.socket.remoteAddress ?? 'unknown';
    const key = `throttle:integrations-public:${ip}`;

    if (this.redis) {
      return this.checkRedis(key, ip);
    }
    return this.checkFallback(key, ip);
  }

  private async checkRedis(key: string, ip: string): Promise<boolean> {
    try {
      const count = await this.redis!.eval(INCR_SCRIPT, 1, key, String(WINDOW_S)) as number;
      if (count > MAX_HITS) {
        const ttl = await this.redis!.ttl(key);
        const retryAfter = Math.max(ttl, 1);
        log.warn({ ip, count }, 'Integrations public rate limit enforced');
        throw new AppException({
          code: ErrorCode.RATE_LIMITED,
          message: 'Too many requests. Please wait before trying again.',
          status: HttpStatus.TOO_MANY_REQUESTS,
          details: { retryAfter, retryAfterMs: retryAfter * 1000, retryAt: new Date(Date.now() + retryAfter * 1000).toISOString() },
          recoverable: true,
          recoveryHint: `Try again in ${retryAfter} seconds.`,
        });
      }
      return true;
    } catch (err) {
      if (err instanceof AppException) throw err;
      log.warn({ err, ip }, 'Redis failed, using fallback');
      return this.checkFallback(key, ip);
    }
  }

  private checkFallback(key: string, ip: string): boolean {
    const now = Date.now();
    const entry = this.fallbackHits.get(key);
    if (!entry || now > entry.resetAt) {
      this.fallbackHits.set(key, { count: 1, resetAt: now + WINDOW_S * 1000 });
      return true;
    }

    if (entry.count >= MAX_HITS) {
      const retryAfter = Math.max(Math.ceil((entry.resetAt - now) / 1000), 1);
      log.warn({ ip, count: entry.count }, 'Integrations public rate limit enforced');
      throw new AppException({
        code: ErrorCode.RATE_LIMITED,
        message: 'Too many requests. Please wait before trying again.',
        status: HttpStatus.TOO_MANY_REQUESTS,
        details: { retryAfter, retryAfterMs: retryAfter * 1000, retryAt: new Date(Date.now() + retryAfter * 1000).toISOString() },
        recoverable: true,
        recoveryHint: `Try again in ${retryAfter} seconds.`,
      });
    }

    entry.count++;
    return true;
  }
}
