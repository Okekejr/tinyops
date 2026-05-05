import { Controller, Get } from '@nestjs/common';
import { Public } from './modules/auth/decorators/public.decorator';
import { getDb } from '@tinyops/db';
import { sql } from 'drizzle-orm';
import type { ComponentHealth } from '@tinyops/shared';

let cachedDbStatus: { status: ComponentHealth; checkedAt: number } | null = null;
const HEALTH_CACHE_TTL_MS = 5_000;
const DB_PROBE_TIMEOUT_MS = 3_000;

@Controller()
export class HealthController {
  @Public()
  @Get('health')
  async health() {
    const dbStatus = await this.probeDatabase();

    return {
      status: dbStatus === 'unavailable' ? 'degraded' : 'ok',
      timestamp: new Date().toISOString(),
      version: process.env.npm_package_version ?? '0.1.0',
      uptime: process.uptime(),
      memory: {
        rss: Math.round(process.memoryUsage().rss / 1024 / 1024),
        heap: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
      },
      database: dbStatus,
    };
  }

  private async probeDatabase(): Promise<ComponentHealth> {
    if (cachedDbStatus && Date.now() - cachedDbStatus.checkedAt < HEALTH_CACHE_TTL_MS) {
      return cachedDbStatus.status;
    }

    let status: ComponentHealth;
    const start = Date.now();
    let timeout: ReturnType<typeof setTimeout>;

    try {
      await Promise.race([
        getDb().execute(sql`SELECT 1`),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error('DB probe timeout')), DB_PROBE_TIMEOUT_MS);
        }),
      ]);
      status = Date.now() - start > 1000 ? 'degraded' : 'healthy';
    } catch {
      status = 'unavailable';
    } finally {
      clearTimeout(timeout!);
    }

    cachedDbStatus = { status, checkedAt: Date.now() };
    return status;
  }
}
