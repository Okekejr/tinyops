import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { getDb, policyEvaluations } from '@tinyops/db';
import { eq, and, gte, inArray } from 'drizzle-orm';
import { logger as rootLogger } from '../../common/logger';

const log = rootLogger.child({ service: 'EnforcementGapTracker' });

const CLUSTER_THRESHOLD = 3;
const CLUSTER_WINDOW_MS = 5 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 10 * 60 * 1000;
const STALE_ENTRY_MS = 30 * 60 * 1000;
const BOOT_WARMUP_WINDOW_MS = 10 * 60 * 1000;

interface FailureEntry {
  count: number;
  firstFailedAt: Date;
  lastFailedAt: Date;
  emitted: boolean;
}

@Injectable()
export class EnforcementGapTracker implements OnModuleInit, OnModuleDestroy {
  private readonly trackers = new Map<string, FailureEntry>();
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;
  private abortController = new AbortController();

  constructor(private readonly eventEmitter: EventEmitter2) {}

  async onModuleInit(): Promise<void> {
    this.cleanupTimer = setInterval(() => this.cleanup(), CLEANUP_INTERVAL_MS);
    await this.warmup();
  }

  onModuleDestroy(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    this.abortController.abort();
  }

  recordFailure(orgId: string, policyId: string, policyName: string, status: string): void {
    const key = `${orgId}:${policyId}`;
    const now = new Date();

    const entry = this.trackers.get(key);
    if (entry) {
      const elapsed = now.getTime() - entry.lastFailedAt.getTime();
      if (elapsed > CLUSTER_WINDOW_MS) {
        this.trackers.set(key, { count: 1, firstFailedAt: now, lastFailedAt: now, emitted: false });
        return;
      }

      entry.count++;
      entry.lastFailedAt = now;

      if (entry.count >= CLUSTER_THRESHOLD && !entry.emitted) {
        entry.emitted = true;
        this.emitGapStarted(orgId, policyId, policyName, status);
      }
    } else {
      this.trackers.set(key, { count: 1, firstFailedAt: now, lastFailedAt: now, emitted: false });
    }
  }

  recordSuccess(orgId: string, policyId: string): void {
    const key = `${orgId}:${policyId}`;
    this.trackers.delete(key);
  }

  private emitGapStarted(orgId: string, policyId: string, policyName: string, status: string): void {
    const cause = status === 'timeout' ? 'timeout_cluster' : 'error_cluster';
    try {
      this.eventEmitter.emit('enforcement.gap.started', {
        orgId,
        policyId,
        policyName,
        cause,
        startedAt: new Date().toISOString(),
      });
    } catch (err) {
      log.error({ err, orgId, policyId }, 'Failed to emit gap.started event');
    }
  }

  private cleanup(): void {
    const cutoff = Date.now() - STALE_ENTRY_MS;
    for (const [key, entry] of this.trackers) {
      if (entry.lastFailedAt.getTime() < cutoff) {
        this.trackers.delete(key);
      }
    }
  }

  private async warmup(): Promise<void> {
    try {
      const db = getDb();
      const since = new Date(Date.now() - BOOT_WARMUP_WINDOW_MS);

      const recentFailures = await db
        .select({
          orgId: policyEvaluations.orgId,
          policyId: policyEvaluations.policyId,
          status: policyEvaluations.status,
          evaluatedAt: policyEvaluations.evaluatedAt,
        })
        .from(policyEvaluations)
        .where(
          and(
            inArray(policyEvaluations.status, ['error', 'timeout', 'circuit_breaker_skip']),
            gte(policyEvaluations.evaluatedAt, since),
          ),
        )
        .limit(500);

      for (const row of recentFailures) {
        if (!row.evaluatedAt) continue;
        const key = `${row.orgId}:${row.policyId}`;
        const entry = this.trackers.get(key);
        if (entry) {
          entry.count++;
          if (row.evaluatedAt > entry.lastFailedAt) {
            entry.lastFailedAt = row.evaluatedAt;
          }
        } else {
          this.trackers.set(key, {
            count: 1,
            firstFailedAt: row.evaluatedAt,
            lastFailedAt: row.evaluatedAt,
            emitted: false,
          });
        }
      }

      log.info({ entries: this.trackers.size }, 'Gap tracker warmup complete');
    } catch (err) {
      log.error({ err }, 'Gap tracker warmup failed — starting cold');
    }
  }
}
