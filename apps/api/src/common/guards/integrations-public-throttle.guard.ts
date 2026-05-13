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
import { THROTTLE_INCR_SCRIPT } from '../redis/throttle-incr-script';

const WINDOW_S = 60;
const MAX_HITS = 60;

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
    const headers = request.headers;

    const installationTarget = headers['x-github-hook-installation-target-id'] as string | undefined;
    const sourceKey = installationTarget
      ? `github-install:${installationTarget}`
      : null;

    const ip = (headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()
      ?? request.ip
      ?? request.socket.remoteAddress
      ?? 'unknown';

    const identifier = sourceKey ?? ip;
    const key = `throttle:integrations-public:${identifier}`;

    if (this.redis) {
      return this.checkRedis(key, identifier);
    }
    return this.checkFallback(key, identifier);
  }

  private async checkRedis(key: string, source: string): Promise<boolean> {
    try {
      const count = await this.redis!.eval(THROTTLE_INCR_SCRIPT, 1, key, String(WINDOW_S)) as number;
      if (count > MAX_HITS) {
        const ttl = await this.redis!.ttl(key);
        const retryAfter = Math.max(ttl, 1);
        log.warn({ source, count }, 'Integrations public rate limit enforced');
        throw new AppException({
          code: ErrorCode.RATE_LIMITED,
          message: 'Too many webhook requests from this source.',
          status: HttpStatus.TOO_MANY_REQUESTS,
          details: {
            retryAfter,
            retryAfterMs: retryAfter * 1000,
            retryAt: new Date(Date.now() + retryAfter * 1000).toISOString(),
            source,
            resource: 'webhook-ingestion',
            current: count,
            limit: MAX_HITS,
            window: `${WINDOW_S} seconds`,
          },
          recoverable: true,
          recoveryHint: `Source "${source}" exceeded ${MAX_HITS} requests per ${WINDOW_S}s. Try again in ${retryAfter} seconds.`,
        });
      }
      return true;
    } catch (err) {
      if (err instanceof AppException) throw err;
      log.warn({ err, source }, 'Redis failed, using fallback');
      return this.checkFallback(key, source);
    }
  }

  private checkFallback(key: string, source: string): boolean {
    const now = Date.now();
    const entry = this.fallbackHits.get(key);
    if (!entry || now > entry.resetAt) {
      this.fallbackHits.set(key, { count: 1, resetAt: now + WINDOW_S * 1000 });
      return true;
    }

    if (entry.count >= MAX_HITS) {
      const retryAfter = Math.max(Math.ceil((entry.resetAt - now) / 1000), 1);
      log.warn({ source, count: entry.count }, 'Integrations public rate limit enforced (fallback)');
      throw new AppException({
        code: ErrorCode.RATE_LIMITED,
        message: 'Too many webhook requests from this source.',
        status: HttpStatus.TOO_MANY_REQUESTS,
        details: {
          retryAfter,
          retryAfterMs: retryAfter * 1000,
          retryAt: new Date(Date.now() + retryAfter * 1000).toISOString(),
          source,
          resource: 'webhook-ingestion',
          current: entry.count,
          limit: MAX_HITS,
          window: `${WINDOW_S} seconds`,
        },
        recoverable: true,
        recoveryHint: `Source "${source}" exceeded ${MAX_HITS} requests per ${WINDOW_S}s. Try again in ${retryAfter} seconds.`,
      });
    }

    entry.count++;
    return true;
  }
}
