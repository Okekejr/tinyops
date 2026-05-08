import {
  Injectable,
  Inject,
  CanActivate,
  ExecutionContext,
  HttpStatus,
  OnModuleDestroy,
} from '@nestjs/common';
import type IORedis from 'ioredis';
import type { Request } from 'express';
import { createHash } from 'crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AppException } from '../app-exception';
import { logger } from '../logger';

const TIER_1_MAX = 10;
const TIER_2_MAX = 15;
const TIER_3_MAX = 25;

const TIER_2_COOLDOWN_S = 30;
const TIER_3_COOLDOWN_S = 120;
const TIER_4_COOLDOWN_S = 900;

const WINDOW_S = 3600;
const MAX_FALLBACK_ENTRIES = 500;
const FALLBACK_TIER_1_MAX = 5;
const CLEANUP_INTERVAL_MS = 5 * 60_000;
const ALERT_COOLDOWN_MS = 4 * 60 * 60_000;
const MAX_GRACE_MS = 2 * 60 * 60 * 1000;
const INVALID_TOKEN_MAX = 10;
const INVALID_TOKEN_WINDOW_S = 60;

const INCR_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return count
`;

const GRACE_SCRIPT = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
local added = tonumber(ARGV[1])
local max = tonumber(ARGV[2])
local newVal = math.min(current + added, max)
redis.call('SET', KEYS[1], tostring(newVal), 'EX', ARGV[3])
return newVal
`;

const log = logger.child({ guard: 'TransferUndoThrottle' });

@Injectable()
export class TransferUndoThrottleGuard implements CanActivate, OnModuleDestroy {
  private readonly fallbackHits = new Map<string, { count: number; resetAt: number }>();
  private readonly alertCooldowns = new Map<string, number>();
  private readonly cleanupInterval: ReturnType<typeof setInterval>;

  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly eventEmitter: EventEmitter2,
  ) {
    this.cleanupInterval = setInterval(() => {
      const now = Date.now();
      for (const [key, entry] of this.fallbackHits) {
        if (now > entry.resetAt) this.fallbackHits.delete(key);
      }
      for (const [key, expiresAt] of this.alertCooldowns) {
        if (now > expiresAt) this.alertCooldowns.delete(key);
      }
    }, CLEANUP_INTERVAL_MS);
  }

  onModuleDestroy(): void {
    clearInterval(this.cleanupInterval);
    this.fallbackHits.clear();
    this.alertCooldowns.clear();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse();
    const ip = request.ip ?? request.socket.remoteAddress ?? 'unknown';

    const token = request.body?.token;
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
      return this.handleInvalidToken(ip, response);
    }

    const tokenHash = createHash('sha256').update(token).digest('hex').slice(0, 16);
    const perIpKey = `throttle:transfer-undo:${tokenHash}:${ip}`;
    const globalKey = `throttle:transfer-undo:global:${tokenHash}`;

    if (this.redis) {
      return this.checkRedis(perIpKey, globalKey, tokenHash, token, ip, response);
    }
    return this.checkFallback(perIpKey, globalKey, tokenHash, token, ip, response);
  }

  private async handleInvalidToken(ip: string, response: any): Promise<boolean> {
    const key = `throttle:transfer-undo:invalid:${ip}`;

    if (this.redis) {
      try {
        const count = await this.redis.eval(INCR_SCRIPT, 1, key, String(INVALID_TOKEN_WINDOW_S)) as number;
        if (count > INVALID_TOKEN_MAX) {
          const ttl = await this.redis.ttl(key);
          response.setHeader('Retry-After', String(Math.max(ttl, 1)));
          throw new AppException({
            code: 'RATE_LIMITED',
            message: 'Too many attempts. Please wait before trying again.',
            status: HttpStatus.TOO_MANY_REQUESTS,
            details: { retryAfterMs: Math.max(ttl, 1) * 1000 },
            recoverable: true,
            recoveryHint: 'Try again shortly.',
          });
        }
      } catch (err) {
        if (err instanceof AppException) throw err;
        log.warn({ err, ip }, 'Redis failed during invalid token check');
      }
    }
    return true;
  }

  private async checkRedis(
    perIpKey: string,
    globalKey: string,
    tokenHash: string,
    token: string,
    ip: string,
    response: any,
  ): Promise<boolean> {
    try {
      const perIpCount = await this.redis!.eval(INCR_SCRIPT, 1, perIpKey, String(WINDOW_S)) as number;
      const globalCount = await this.redis!.eval(INCR_SCRIPT, 1, globalKey, String(WINDOW_S)) as number;

      const count = Math.max(perIpCount, globalCount);
      return this.enforce(count, tokenHash, token, ip, response, 'redis');
    } catch (err) {
      if (err instanceof AppException) throw err;
      log.warn({ err, ip, tokenHash }, 'Redis failed, using fallback');
      return this.checkFallback(perIpKey, globalKey, tokenHash, token, ip, response);
    }
  }

  private checkFallback(
    perIpKey: string,
    globalKey: string,
    tokenHash: string,
    token: string,
    ip: string,
    response: any,
  ): boolean {
    const now = Date.now();

    if (this.fallbackHits.size >= MAX_FALLBACK_ENTRIES) {
      const oldest = this.fallbackHits.keys().next().value;
      if (oldest) this.fallbackHits.delete(oldest);
    }

    const perIpEntry = this.fallbackHits.get(perIpKey);
    if (!perIpEntry || now > perIpEntry.resetAt) {
      this.fallbackHits.set(perIpKey, { count: 1, resetAt: now + WINDOW_S * 1000 });
    } else {
      perIpEntry.count++;
    }

    const globalEntry = this.fallbackHits.get(globalKey);
    if (!globalEntry || now > globalEntry.resetAt) {
      this.fallbackHits.set(globalKey, { count: 1, resetAt: now + WINDOW_S * 1000 });
    } else {
      globalEntry.count++;
    }

    const perIpCount = this.fallbackHits.get(perIpKey)!.count;
    const globalCount = this.fallbackHits.get(globalKey)!.count;
    const count = Math.max(perIpCount, globalCount);

    return this.enforce(count, tokenHash, token, ip, response, 'fallback');
  }

  private enforce(
    count: number,
    tokenHash: string,
    token: string,
    ip: string,
    response: any,
    mode: 'redis' | 'fallback',
  ): boolean {
    const threshold = mode === 'fallback' ? FALLBACK_TIER_1_MAX : TIER_1_MAX;

    if (count <= threshold) return true;

    const { cooldownS, tier } = this.getTierCooldown(count, mode);
    const cooldownMs = cooldownS * 1000;
    const lockoutEnd = new Date(Date.now() + cooldownMs);
    const lockoutEndIso = lockoutEnd.toISOString();

    log.info({ tokenHash, ip, tier, count, mode }, 'Transfer-undo rate limit enforced');

    response.setHeader('Retry-After', String(cooldownS));
    response.setHeader('X-RateLimit-Limit', String(threshold));
    response.setHeader('X-RateLimit-Remaining', '0');
    response.setHeader('X-RateLimit-Reset', String(Math.ceil(Date.now() / 1000) + cooldownS));

    this.onBlocked(tokenHash, token, ip, count, tier, cooldownMs);

    throw new AppException({
      code: 'RATE_LIMITED',
      message: 'Too many attempts. Please wait before trying again.',
      status: HttpStatus.TOO_MANY_REQUESTS,
      details: {
        retryAfterMs: cooldownMs,
        tier,
        windowPausedUntil: tier >= 3 ? lockoutEndIso : undefined,
      },
      recoverable: true,
      recoveryHint: `Try again in ${cooldownS} seconds.`,
    });
  }

  private getTierCooldown(count: number, mode: 'redis' | 'fallback'): { cooldownS: number; tier: number } {
    const t1 = mode === 'fallback' ? FALLBACK_TIER_1_MAX : TIER_1_MAX;
    const t2 = mode === 'fallback' ? Math.ceil(TIER_2_MAX / 2) : TIER_2_MAX;
    const t3 = mode === 'fallback' ? Math.ceil(TIER_3_MAX / 2) : TIER_3_MAX;

    if (count <= t2) return { cooldownS: TIER_2_COOLDOWN_S, tier: 2 };
    if (count <= t3) return { cooldownS: TIER_3_COOLDOWN_S, tier: 3 };
    return { cooldownS: TIER_4_COOLDOWN_S, tier: 4 };
  }

  private onBlocked(tokenHash: string, token: string, ip: string, count: number, tier: number, cooldownMs: number): void {
    if (this.redis) {
      const blockedKey = `throttle:transfer-undo:blocked:${tokenHash}`;
      // intentional: fire-and-forget counter — non-critical display metric
      this.redis.incr(blockedKey).catch((err) => log.warn({ err, tokenHash }, 'Failed to increment blocked counter'));
      this.redis.expire(blockedKey, 25 * 3600).catch((err) => log.warn({ err, tokenHash }, 'Failed to set blocked key TTL'));
    }

    if (tier >= 3 && this.redis) {
      const graceKey = `transfer-undo:grace:${tokenHash}`;
      // intentional: fire-and-forget grace accumulation — non-critical UX enhancement
      this.redis.eval(GRACE_SCRIPT, 1, graceKey, String(cooldownMs), String(MAX_GRACE_MS), String(25 * 3600))
        .catch((err) => log.warn({ err, tokenHash }, 'Failed to accumulate grace period'));
    }

    if (tier >= 4) {
      this.emitSecurityAlert(tokenHash, token, ip, count);
    }
  }

  private emitSecurityAlert(tokenHash: string, token: string, ip: string, attemptCount: number): void {
    const now = Date.now();
    const cooldownKey = `alert:${tokenHash}`;

    if (this.redis) {
      const redisKey = `security:transfer-undo-alert:${tokenHash}`;
      this.redis.set(redisKey, '1', 'EX', Math.ceil(ALERT_COOLDOWN_MS / 1000), 'NX')
        .then((result) => {
          if (result === 'OK') {
            this.eventEmitter.emit('security.transfer_undo_brute_force', {
              token,
              tokenHash,
              ip,
              attemptCount,
              timestamp: new Date(),
            });
          }
        })
        .catch((err) => log.error({ err, tokenHash }, 'Failed to check alert cooldown'));
    } else {
      const existingCooldown = this.alertCooldowns.get(cooldownKey);
      if (!existingCooldown || now > existingCooldown) {
        this.alertCooldowns.set(cooldownKey, now + ALERT_COOLDOWN_MS);
        this.eventEmitter.emit('security.transfer_undo_brute_force', {
          token,
          tokenHash,
          ip,
          attemptCount,
          timestamp: new Date(),
        });
      }
    }
  }
}
