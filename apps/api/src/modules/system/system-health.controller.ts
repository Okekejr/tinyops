import { Controller, Get, Inject, Query, Req, UseGuards } from '@nestjs/common';
import type IORedis from 'ioredis';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { WebhookRateLimiter } from '../webhooks/webhook-rate-limiter';
import { WebhookDeliveriesService } from '../webhooks/webhook-deliveries.service';
import type { SystemHealthResponse, ComponentHealth, WebhookHealthStats } from '@tinyops/shared';
import { getDb, getPoolStats } from '@tinyops/db';
import { sql } from 'drizzle-orm';

const DB_PROBE_TIMEOUT_MS = 3_000;

@Controller('api/system')
export class SystemHealthController {
  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly rateLimiter: WebhookRateLimiter,
    private readonly deliveriesService: WebhookDeliveriesService,
  ) {}

  @Get('health')
  @UseGuards(JwtGuard, OrgGuard)
  async getHealth(): Promise<SystemHealthResponse> {
    const [redisStatus, dbStatus] = await Promise.all([
      this.checkRedis(),
      this.checkDatabase(),
    ]);

    const poolStats = getPoolStats();

    return {
      redis: redisStatus,
      queue: redisStatus,
      database: dbStatus,
      pool: {
        maxPerPool: poolStats.maxPerPool,
        totalMax: poolStats.totalMax,
        peakConcurrentQueries: poolStats.peakConcurrentQueries,
      },
      rateLimiter: this.rateLimiter.getMode(),
      timestamp: new Date().toISOString(),
    };
  }

  @Get('webhook-health-stats')
  @UseGuards(JwtGuard, OrgGuard)
  async getWebhookHealthStats(
    @Req() req: AuthenticatedRequest,
    @Query('period') period?: string,
  ): Promise<WebhookHealthStats> {
    const validPeriod = ['24h', '7d', '30d'].includes(period ?? '') ? period as '24h' | '7d' | '30d' : '7d';
    return this.deliveriesService.getHealthStats(req.user.orgId, validPeriod);
  }

  private async checkRedis(): Promise<ComponentHealth> {
    if (!this.redis) return 'unavailable';
    try {
      await this.redis.ping();
      return 'healthy';
    } catch {
      return 'degraded';
    }
  }

  private async checkDatabase(): Promise<ComponentHealth> {
    const start = Date.now();
    let timeout: ReturnType<typeof setTimeout>;
    try {
      await Promise.race([
        getDb().execute(sql`SELECT 1`),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error('DB probe timeout')), DB_PROBE_TIMEOUT_MS);
        }),
      ]);
      return Date.now() - start > 1000 ? 'degraded' : 'healthy';
    } catch {
      return 'unavailable';
    } finally {
      clearTimeout(timeout!);
    }
  }
}
