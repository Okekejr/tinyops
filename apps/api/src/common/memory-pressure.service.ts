import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { cacheRegistry } from './cache-registry';
import { logger } from './logger';
import { appConfig } from './app-config';

const PRESSURE_CHECK_INTERVAL_MS = 30_000;
const EVICTION_THRESHOLD = 0.80;
const DEGRADED_THRESHOLD = 0.90;

@Injectable()
export class MemoryPressureService implements OnModuleInit, OnModuleDestroy {
  private interval: NodeJS.Timeout | null = null;
  private degraded = false;
  private containerLimitBytes: number;

  constructor() {
    this.containerLimitBytes = appConfig.containerMemoryLimitMb * 1024 * 1024;
  }

  onModuleInit(): void {
    this.interval = setInterval(() => this.check(), PRESSURE_CHECK_INTERVAL_MS);
    logger.info({ containerLimitMb: appConfig.containerMemoryLimitMb }, 'Memory pressure monitor started');
  }

  onModuleDestroy(): void {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
  }

  isDegraded(): boolean {
    return this.degraded;
  }

  private check(): void {
    const { rss } = process.memoryUsage();
    const ratio = rss / this.containerLimitBytes;

    if (ratio >= DEGRADED_THRESHOLD) {
      if (!this.degraded) {
        logger.warn({ rss, containerLimit: this.containerLimitBytes, ratio }, 'Memory pressure CRITICAL — clearing all caches');
        cacheRegistry.evictAll();
        this.degraded = true;
      }
    } else if (ratio >= EVICTION_THRESHOLD) {
      logger.warn({ rss, containerLimit: this.containerLimitBytes, ratio }, 'Memory pressure HIGH — proactively evicting oldest cache entries');
      cacheRegistry.evictOldestAll();
      this.degraded = false;
    } else {
      this.degraded = false;
    }
  }
}
