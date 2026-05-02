import { Injectable, Inject, CanActivate, ExecutionContext, HttpException, HttpStatus, OnModuleDestroy } from '@nestjs/common';
import type IORedis from 'ioredis';
import type { AuthenticatedRequest } from '../../modules/auth/guards/jwt.guard';

const WINDOW_MS = 60_000;
const MAX_HITS = 10;

@Injectable()
export class SlugCheckThrottleGuard implements CanActivate, OnModuleDestroy {
  private readonly fallbackHits = new Map<string, { count: number; resetAt: number }>();
  private readonly cleanupInterval: ReturnType<typeof setInterval>;

  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {
    this.cleanupInterval = setInterval(() => {
      const now = Date.now();
      for (const [key, entry] of this.fallbackHits) {
        if (now > entry.resetAt) this.fallbackHits.delete(key);
      }
    }, 5 * 60_000);
  }

  onModuleDestroy(): void {
    clearInterval(this.cleanupInterval);
    this.fallbackHits.clear();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const key = `slug-check:${request.user?.userId ?? request.ip}`;

    if (this.redis) {
      return this.checkRedis(key);
    }
    return this.checkFallback(key);
  }

  private async checkRedis(key: string): Promise<boolean> {
    try {
      const redisKey = `throttle:${key}`;
      const count = await this.redis!.incr(redisKey);
      if (count === 1) {
        await this.redis!.expire(redisKey, Math.ceil(WINDOW_MS / 1000));
      }
      if (count > MAX_HITS) {
        throw new HttpException('Rate limit reached. Try again in a moment.', HttpStatus.TOO_MANY_REQUESTS);
      }
      return true;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      return this.checkFallback(key);
    }
  }

  private checkFallback(key: string): boolean {
    if (this.fallbackHits.size >= 500) {
      const oldest = this.fallbackHits.keys().next().value;
      if (oldest) this.fallbackHits.delete(oldest);
    }

    const now = Date.now();
    const entry = this.fallbackHits.get(key);
    if (!entry || now > entry.resetAt) {
      this.fallbackHits.set(key, { count: 1, resetAt: now + WINDOW_MS });
      return true;
    }

    if (entry.count >= MAX_HITS) {
      throw new HttpException('Rate limit reached. Try again in a moment.', HttpStatus.TOO_MANY_REQUESTS);
    }

    entry.count++;
    return true;
  }
}
