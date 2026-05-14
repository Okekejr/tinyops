import { Injectable, Inject, HttpStatus, OnModuleDestroy } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { getDb, findings, rules, organizations } from '@tinyops/db';
import { eq, and, lt, gt, max, isNotNull, sql, desc } from 'drizzle-orm';
import type IORedis from 'ioredis';
import {
  PR_HEALTH_PACK_ID,
  PR_HEALTH_RULES,
  SCORE_WEIGHTS,
  PLAN_LIMITS,
  TIME_MS,
  getNextTier,
  type PlanType,
  type Finding,
  type ScanResult,
  type SwitchPhase,
  type SwitchProgress,
  type SwitchStatusResponse,
  type PrScanPhase,
  type PrScanProgress,
  type PrScanStatusResponse,
} from '@tinyops/shared';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { RuleParserService } from '../rules/rule-parser.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { RulesService } from '../rules/rules.service';
import { AppException } from '../../common/app-exception';
import { AuditWriterService } from '../../common/services/audit-writer.service';
import { logger } from '../../common/logger';
import { RedisStateStore } from '../../common/redis-state-store';
import { BoundedMap } from '../../common/bounded-map';
import { CACHE_NAMES } from '../../common/cache-names';
import { QUEUE_NAMES, TIMEOUTS } from '../../common/queue-config';

interface SwitchState {
  switchId: string;
  targetRepo: string;
  status: 'running' | 'completed' | 'failed' | 'abandoned';
  phase: SwitchPhase;
  progress: SwitchProgress | null;
  result?: ScanResult;
  error?: string;
  completedAt?: number;
  actorId?: string;
  details?: Record<string, unknown>;
  startedAt: number;
  abandonedAt?: number;
  abandonReason?: 'ttl_expired' | 'force_cancelled';
}

interface ScanState {
  scanId: string;
  status: 'running' | 'completed' | 'failed' | 'abandoned';
  phase: PrScanPhase;
  progress: PrScanProgress | null;
  result?: ScanResult;
  error?: string;
  partial?: boolean;
  partialReason?: string;
  completedAt?: number;
  startedAt: number;
  actorId?: string;
  abandonedAt?: number;
  abandonReason?: 'ttl_expired' | 'force_cancelled';
}

interface CooldownEntry {
  at: number;
  previousRepo: string;
}

@Injectable()
export class PrHealthService implements OnModuleDestroy {
  private readonly SWITCH_COOLDOWN_MS = 5 * 60 * 1000;
  private readonly UNDO_WINDOW_MS = 30 * 1000;
  private readonly SCAN_TIMEOUT_MS = TIMEOUTS.SCAN_HARD_TIMEOUT_MS;
  private readonly SCAN_WAIT_TIMEOUT_MS = TIMEOUTS.CLEANUP_BATCH_MS;
  private readonly LOCK_TTL_MS = 10 * 60 * 1000;
  private readonly ZOMBIE_CHECK_INTERVAL_MS = 60_000;
  private static readonly PROGRESS_FLUSH_MS = TIMEOUTS.SCAN_PROGRESS_FLUSH_MS;
  private static readonly MAX_RECOVERY_ATTEMPTS = 3;

  private readonly switchState: RedisStateStore<SwitchState>;
  private readonly scanState: RedisStateStore<ScanState>;
  private readonly cooldowns: RedisStateStore<CooldownEntry>;

  private readonly switchInProgress = new BoundedMap<string, number>({
    maxSize: 500,
    ttlMs: 10 * 60 * 1000,
    mode: 'count',
    name: CACHE_NAMES.PR_HEALTH_SWITCH_LOCK,
    onPressureWarning: (stats) => {
      logger.warn({ stats }, 'PR Health switch lock cache approaching capacity');
    },
  });

  private readonly scanInProgress = new BoundedMap<string, number>({
    maxSize: 500,
    ttlMs: 10 * 60 * 1000,
    mode: 'count',
    name: CACHE_NAMES.PR_HEALTH_SCAN_LOCK,
    onPressureWarning: (stats) => {
      logger.warn({ stats }, 'PR Health scan lock cache approaching capacity');
    },
  });

  private readonly cancelledScans = new BoundedMap<string, number>({
    maxSize: 500,
    ttlMs: 10 * 60 * 1000,
    mode: 'count',
    name: CACHE_NAMES.PR_HEALTH_CANCELLED_SCANS,
    onPressureWarning: (stats) => {
      logger.warn({ stats }, 'PR Health cancelled scans cache approaching capacity');
    },
  });

  private readonly cancelledSwitches = new BoundedMap<string, number>({
    maxSize: 500,
    ttlMs: 10 * 60 * 1000,
    mode: 'count',
    name: CACHE_NAMES.PR_HEALTH_CANCELLED_SWITCHES,
    onPressureWarning: (stats) => {
      logger.warn({ stats }, 'PR Health cancelled switches cache approaching capacity');
    },
  });
  private zombieCleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly integrationsService: IntegrationsService,
    private readonly rulesService: RulesService,
    private readonly parser: RuleParserService,
    private readonly eventEmitter: EventEmitter2,
    private readonly auditWriter: AuditWriterService,
    @InjectQueue(QUEUE_NAMES.NOTIFICATION_TRIGGERS) private readonly notificationTriggersQueue: Queue,
  ) {
    this.switchState = new RedisStateStore<SwitchState>(redis, 'switch-state', 660);
    this.scanState = new RedisStateStore<ScanState>(redis, 'scan-state', 660);
    this.cooldowns = new RedisStateStore<CooldownEntry>(redis, 'cooldown', 300);
    this.zombieCleanupTimer = setInterval(() => this.cleanupZombies(), this.ZOMBIE_CHECK_INTERVAL_MS);
  }

  onModuleDestroy(): void {
    if (this.zombieCleanupTimer) clearInterval(this.zombieCleanupTimer);
    this.switchState.clear();
    this.scanState.clear();
    this.cooldowns.clear();
    this.switchInProgress.destroy();
    this.scanInProgress.destroy();
    this.cancelledScans.destroy();
    this.cancelledSwitches.destroy();
  }

  // ── Switch-repo: cooldown ──────────────────────────────────────────

  private async enforceSwitchCooldown(orgId: string, targetRepo: string): Promise<void> {
    const last = await this.cooldowns.get(orgId);
    if (!last) return;
    const elapsed = Date.now() - last.at;
    if (elapsed >= this.SWITCH_COOLDOWN_MS) {
      await this.cooldowns.delete(orgId);
      return;
    }
    if (targetRepo === last.previousRepo && elapsed < this.UNDO_WINDOW_MS) return;
    const remaining = Math.ceil((this.SWITCH_COOLDOWN_MS - elapsed) / 1000);
    throw new AppException({
      code: 'RATE_LIMITED',
      message: `You recently switched repos. To prevent GitHub rate limits, please wait ${remaining} seconds before switching again.`,
      status: HttpStatus.TOO_MANY_REQUESTS,
    });
  }

  async getCooldownState(orgId: string): Promise<{ active: boolean; remainingMs: number }> {
    const entry = await this.cooldowns.get(orgId);
    if (!entry) return { active: false, remainingMs: 0 };
    const elapsed = Date.now() - entry.at;
    if (elapsed >= this.SWITCH_COOLDOWN_MS) {
      await this.cooldowns.delete(orgId);
      return { active: false, remainingMs: 0 };
    }
    return { active: true, remainingMs: this.SWITCH_COOLDOWN_MS - elapsed };
  }

  // ── Switch-repo: fire-and-forget ───────────────────────────────────

  async startSwitch(orgId: string, newRepo: string, plan: PlanType, actorId: string): Promise<{ switchId: string; status: 'running'; targetRepo?: string; startedAt?: string }> {
    if (this.switchInProgress.has(orgId)) {
      const current = await this.switchState.get(orgId);
      return {
        switchId: orgId,
        status: 'running',
        targetRepo: current?.targetRepo,
        startedAt: current?.startedAt ? new Date(current.startedAt).toISOString() : undefined,
      };
    }

    await this.enforceSwitchCooldown(orgId, newRepo);

    if (!/^[\w.-]+\/[\w.-]+$/.test(newRepo)) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Invalid repository format. Expected owner/repo.', status: HttpStatus.BAD_REQUEST });
    }

    const now = Date.now();
    await this.switchState.set(orgId, {
      switchId: orgId,
      targetRepo: newRepo,
      status: 'running',
      phase: 'validating',
      progress: null,
      actorId,
      startedAt: now,
    });
    this.switchInProgress.set(orgId, now);
    logger.info({ orgId, newRepo, actorId }, 'PR switch started');

    this.executeSwitch(orgId, newRepo, plan, actorId)
      .then(async (result) => {
        const current = await this.switchState.get(orgId);
        if (current?.status === 'abandoned') return;
        await this.switchState.set(orgId, {
          switchId: orgId,
          targetRepo: newRepo,
          status: 'completed',
          phase: 'complete',
          progress: null,
          result,
          completedAt: Date.now(),
          startedAt: now,
          actorId,
        });
        logger.info({ orgId, newRepo, durationMs: Date.now() - now }, 'PR switch completed');
      })
      .catch(async (err) => {
        const current = await this.switchState.get(orgId);
        if (current?.status === 'abandoned') return;
        await this.switchState.set(orgId, {
          switchId: orgId,
          targetRepo: newRepo,
          status: 'failed',
          phase: 'failed',
          progress: null,
          error: err.message ?? 'Switch failed',
          details: err.errorDetails ?? undefined,
          completedAt: Date.now(),
          startedAt: now,
          actorId,
        });
        await this.cooldowns.delete(orgId);
        logger.error({ orgId, newRepo, durationMs: Date.now() - now, err: err.message }, 'PR switch failed');
      })
      .finally(() => {
        this.switchInProgress.delete(orgId);
      });

    return { switchId: orgId, status: 'running' };
  }

  async getSwitchState(orgId: string): Promise<SwitchStatusResponse> {
    const state = await this.switchState.get(orgId);
    if (!state) {
      return { switchId: '', targetRepo: '', status: 'not_found', phase: 'validating', progress: null };
    }

    if (state.status === 'running' && !this.switchInProgress.has(orgId)) {
      const abandonedState: SwitchState = {
        ...state,
        status: 'abandoned',
        abandonedAt: Date.now(),
        abandonReason: 'ttl_expired',
      };
      await this.switchState.set(orgId, abandonedState);

      this.eventEmitter.emit('operation.auto-recovered', {
        orgId,
        operation: 'pr-switch',
        startedAt: state.startedAt,
        abandonedAt: Date.now(),
        reason: 'ttl_expired',
      });

      logger.warn({ orgId, startedAt: state.startedAt, elapsed: Date.now() - state.startedAt }, 'PR switch lock expired by TTL — marking abandoned');

      return {
        switchId: state.switchId,
        targetRepo: state.targetRepo,
        status: 'abandoned',
        phase: state.phase,
        progress: state.progress,
        error: 'This operation took too long and was automatically stopped. You can try again.',
        details: state.details,
        startedAt: new Date(state.startedAt).toISOString(),
        ttlExpiresAt: new Date(state.startedAt + this.LOCK_TTL_MS).toISOString(),
        abandonedAt: new Date().toISOString(),
        abandonReason: 'ttl_expired',
      };
    }

    return {
      switchId: state.switchId,
      targetRepo: state.targetRepo,
      status: state.status,
      phase: state.phase,
      progress: state.progress,
      result: state.result,
      error: state.error,
      details: state.details,
      startedAt: state.startedAt ? new Date(state.startedAt).toISOString() : undefined,
      ttlExpiresAt: state.startedAt ? new Date(state.startedAt + this.LOCK_TTL_MS).toISOString() : undefined,
      abandonedAt: state.abandonedAt ? new Date(state.abandonedAt).toISOString() : undefined,
      abandonReason: state.abandonReason,
    };
  }

  private async executeSwitch(orgId: string, newRepo: string, plan: PlanType, actorId: string): Promise<ScanResult> {
    const checkCancelled = () => {
      if (this.cancelledSwitches.has(orgId)) {
        this.cancelledSwitches.delete(orgId);
        throw new AppException({ code: 'CONFLICT', message: 'Switch cancelled by user', status: HttpStatus.CONFLICT });
      }
    };

    const updatePhase = async (phase: SwitchPhase) => {
      const state = await this.switchState.get(orgId);
      if (state) {
        state.phase = phase;
        await this.switchState.set(orgId, state);
      }
    };

    const currentStatus = await this.getPackStatus(orgId);
    const previousRepo = currentStatus.repo as string | null;
    await this.cooldowns.set(orgId, { at: Date.now(), previousRepo: previousRepo ?? newRepo });

    try {
      await this.integrationsService.fetchData(orgId, 'github', 'repo.open_issues', { repo: newRepo });
    } catch {
      await this.cooldowns.delete(orgId);
      throw new AppException({ code: 'NOT_FOUND', message: `Repository "${newRepo}" not found or not accessible.`, status: HttpStatus.NOT_FOUND, recoverable: false });
    }

    checkCancelled();
    await updatePhase('deactivating');
    await this.deactivatePack(orgId);

    checkCancelled();
    await updatePhase('activating');
    let rollbackSucceeded = false;
    try {
      await this.activatePack(orgId, newRepo, plan);
    } catch (activationError) {
      logger.error(
        { orgId, newRepo, err: String(activationError) },
        'Pack activation failed for new repo',
      );

      if (previousRepo) {
        try {
          await this.activatePack(orgId, previousRepo, plan);
          rollbackSucceeded = true;
        } catch (rollbackError) {
          logger.error(
            { orgId, previousRepo, newRepo, err: String(rollbackError) },
            'CRITICAL: Rollback failed — org left without active monitoring',
          );

          this.eventEmitter.emit('system.degraded', {
            orgId,
            type: 'pr-health-rollback-failed',
            message: `PR Health monitoring is broken. Rollback to ${previousRepo} failed after switch attempt to ${newRepo}.`,
          });

          await this.markMonitoringDegraded(
            orgId,
            `Rollback to ${previousRepo} failed after switch attempt to ${newRepo}`,
            previousRepo,
          ).catch((dbErr) => {
            logger.error({ orgId, err: String(dbErr) }, 'Failed to persist degraded state to DB');
          });

          await this.auditWriter.write({
            orgId,
            actorId,
            action: 'monitoring.degraded',
            resourceType: 'pr-health',
            resourceId: orgId,
            resourceName: `${previousRepo} → ${newRepo}`,
            metadata: { previousRepo, newRepo, reason: 'rollback_failed' },
          }).catch((err) => {
            logger.warn({ orgId, err: String(err) }, 'Failed to write audit entry for degraded monitoring');
          });
        }
      }

      await this.cooldowns.delete(orgId);

      throw new AppException({
        code: 'SERVICE_UNAVAILABLE',
        message: rollbackSucceeded
          ? `Something went wrong switching repos. Your previous monitoring for ${previousRepo} has been restored.`
          : `Monitoring is currently inactive for both ${previousRepo ?? 'your previous repo'} and ${newRepo}. Please set up monitoring again.`,
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        details: rollbackSucceeded
          ? undefined
          : { previousRepo, newRepo, rollbackFailed: true },
      });
    }

    if (this.scanInProgress.has(orgId)) {
      try {
        await new Promise<void>((resolve) => {
          const start = Date.now();
          const check = () => {
            if (!this.scanInProgress.has(orgId)) { resolve(); return; }
            if (Date.now() - start > this.SCAN_WAIT_TIMEOUT_MS) {
              logger.warn({ orgId, waitedMs: Date.now() - start }, 'Scan-wait timeout — proceeding with fresh scan');
              resolve();
              return;
            }
            setTimeout(check, 500);
          };
          check();
        });
      } catch { /* proceed with our own scan */ }
    }

    checkCancelled();
    await updatePhase('scanning');
    const state = await this.switchState.get(orgId);
    if (state) {
      state.progress = { phase: 'scanning', scanProgress: { scanned: 0, total: 0 } };
      await this.switchState.set(orgId, state);
    }

    let lastSwitchFlush = 0;
    let progressStaleFlag = false;

    const onProgress = (scanned: number, total: number) => {
      const now = Date.now();
      if (now - lastSwitchFlush >= PrHealthService.PROGRESS_FLUSH_MS) {
        lastSwitchFlush = now;
        this.switchState.get(orgId).then((s) => {
          if (s?.progress) {
            s.progress.scanProgress = { scanned, total };
            s.progress.progressStale = progressStaleFlag;
            progressStaleFlag = false;
            this.switchState.set(orgId, s).catch((err) => {
              logger.error({ err, orgId }, 'Failed to write scan progress state');
              progressStaleFlag = true;
            });
          }
        }).catch((err) => {
          logger.error({ err, orgId }, 'Failed to read scan progress state');
          progressStaleFlag = true;
        });
      }
    };

    try {
      return await this.executeScan(orgId, newRepo, onProgress);
    } catch (err) {
      return {
        repo: newRepo,
        totalPrs: 0,
        findings: [],
        score: null,
        scannedAt: new Date().toISOString(),
        empty: true,
        partial: true,
        partialReason: `Scan failed: ${(err as Error).message}`,
      };
    }
  }

  // ── Scan: fire-and-forget ──────────────────────────────────────────

  async startScan(orgId: string, repo: string, actorId?: string): Promise<{ scanId: string; status: 'running'; startedAt?: string }> {
    if (this.scanInProgress.has(orgId)) {
      const current = await this.scanState.get(orgId);
      return {
        scanId: orgId,
        status: 'running',
        startedAt: current?.startedAt ? new Date(current.startedAt).toISOString() : undefined,
      };
    }

    const now = Date.now();
    await this.scanState.set(orgId, {
      scanId: orgId,
      status: 'running',
      phase: 'connecting',
      progress: null,
      startedAt: now,
      actorId,
    });
    this.scanInProgress.set(orgId, now);
    logger.info({ orgId, repo, actorId }, 'PR scan started');

    let pendingProgress: PrScanProgress | null = null;
    let lastFlushAt = 0;

    const onProgress = (scanned: number, total: number, currentPr?: { number: number; title: string }) => {
      pendingProgress = { scanned, total, currentPr };
      const ts = Date.now();
      if (ts - lastFlushAt >= PrHealthService.PROGRESS_FLUSH_MS) {
        lastFlushAt = ts;
        this.scanState.set(orgId, {
          scanId: orgId,
          status: 'running',
          phase: 'analyzing',
          progress: pendingProgress,
          startedAt: now,
          actorId,
        }).catch((err) => {
          logger.error({ err, orgId }, 'Failed to write scan progress state');
        });
      }
    };

    this.executeScan(orgId, repo, onProgress)
      .then(async (result) => {
        const current = await this.scanState.get(orgId);
        if (current?.status === 'abandoned') return;
        await this.scanState.set(orgId, {
          scanId: orgId,
          status: 'completed',
          phase: 'complete',
          progress: pendingProgress,
          result,
          partial: result.partial || undefined,
          partialReason: result.partialReason,
          completedAt: Date.now(),
          startedAt: now,
          actorId,
        });
        logger.info({ orgId, repo, durationMs: Date.now() - now, totalPrs: result.totalPrs, partial: result.partial }, 'PR scan completed');
      })
      .catch(async (err) => {
        const current = await this.scanState.get(orgId);
        if (current?.status === 'abandoned') return;
        await this.scanState.set(orgId, {
          scanId: orgId,
          status: 'failed',
          phase: 'failed',
          progress: pendingProgress,
          error: err.message ?? 'Scan failed',
          completedAt: Date.now(),
          startedAt: now,
          actorId,
        });
        logger.error({ orgId, repo, durationMs: Date.now() - now, err: err.message }, 'PR scan failed');
      })
      .finally(() => {
        this.scanInProgress.delete(orgId);
      });

    return { scanId: orgId, status: 'running' };
  }

  async getScanState(orgId: string): Promise<PrScanStatusResponse> {
    const state = await this.scanState.get(orgId);
    if (!state) {
      return { scanId: '', status: 'not_found', phase: 'connecting', progress: null };
    }

    if (state.status === 'running' && !this.scanInProgress.has(orgId)) {
      const abandonedState: ScanState = {
        ...state,
        status: 'abandoned',
        abandonedAt: Date.now(),
        abandonReason: 'ttl_expired',
      };
      await this.scanState.set(orgId, abandonedState);

      this.eventEmitter.emit('operation.auto-recovered', {
        orgId,
        operation: 'pr-scan',
        startedAt: state.startedAt,
        abandonedAt: Date.now(),
        reason: 'ttl_expired',
      });

      logger.warn({ orgId, startedAt: state.startedAt, elapsed: Date.now() - state.startedAt }, 'PR scan lock expired by TTL — marking abandoned');

      return {
        scanId: state.scanId,
        status: 'abandoned',
        phase: state.phase,
        progress: state.progress,
        error: 'This scan took too long and was automatically stopped. Click "Retry" to try again.',
        partial: state.partial,
        partialReason: 'Operation abandoned due to timeout',
        startedAt: new Date(state.startedAt).toISOString(),
        ttlExpiresAt: new Date(state.startedAt + this.LOCK_TTL_MS).toISOString(),
        abandonedAt: new Date().toISOString(),
        abandonReason: 'ttl_expired',
      };
    }

    return {
      scanId: state.scanId,
      status: state.status,
      phase: state.phase,
      progress: state.progress,
      result: state.result,
      error: state.error,
      partial: state.partial,
      partialReason: state.partialReason,
      startedAt: state.startedAt ? new Date(state.startedAt).toISOString() : undefined,
      ttlExpiresAt: state.startedAt ? new Date(state.startedAt + this.LOCK_TTL_MS).toISOString() : undefined,
      abandonedAt: state.abandonedAt ? new Date(state.abandonedAt).toISOString() : undefined,
      abandonReason: state.abandonReason,
    };
  }

  // ── Force-cancel ───────────────────────────────────────────────────

  async forceCancelScan(orgId: string, actorId: string): Promise<{ cancelled: boolean; wasRunning: boolean }> {
    const wasRunning = this.scanInProgress.has(orgId);

    if (!wasRunning) {
      return { cancelled: true, wasRunning: false };
    }

    this.cancelledScans.set(orgId, Date.now());
    this.scanInProgress.delete(orgId);

    const state = await this.scanState.get(orgId);
    if (state && state.status === 'running') {
      await this.scanState.set(orgId, {
        ...state,
        status: 'abandoned',
        abandonedAt: Date.now(),
        abandonReason: 'force_cancelled',
      });
    }

    await this.auditWriter.write({
      orgId,
      actorId,
      action: 'pr-scan.force-cancelled',
      resourceType: 'pr-health',
      resourceId: orgId,
      resourceName: null,
      metadata: { wasRunning, previousPhase: state?.phase, elapsedMs: state?.startedAt ? Date.now() - state.startedAt : undefined },
    });

    logger.info({ orgId, wasRunning }, 'PR Health scan force-cancelled');
    return { cancelled: true, wasRunning };
  }

  async forceCancelSwitch(orgId: string, actorId: string): Promise<{ cancelled: boolean; wasRunning: boolean; rollbackAdvice?: string }> {
    const wasRunning = this.switchInProgress.has(orgId);

    if (!wasRunning) {
      return { cancelled: true, wasRunning: false };
    }

    this.cancelledSwitches.set(orgId, Date.now());
    this.switchInProgress.delete(orgId);

    const state = await this.switchState.get(orgId);
    if (state && state.status === 'running') {
      await this.switchState.set(orgId, {
        ...state,
        status: 'abandoned',
        abandonedAt: Date.now(),
        abandonReason: 'force_cancelled',
      });
    }

    await this.cooldowns.delete(orgId);

    let rollbackAdvice: string | undefined;
    if (state?.phase === 'deactivating' || state?.phase === 'activating') {
      rollbackAdvice = 'Monitoring may need re-activation. Check your PR Health status and re-activate if needed.';
    }

    await this.auditWriter.write({
      orgId,
      actorId,
      action: 'pr-switch.force-cancelled',
      resourceType: 'pr-health',
      resourceId: orgId,
      resourceName: state?.targetRepo ?? null,
      metadata: { wasRunning, previousPhase: state?.phase, rollbackAdvice, elapsedMs: state?.startedAt ? Date.now() - state.startedAt : undefined },
    });

    logger.info({ orgId, wasRunning, phase: state?.phase }, 'PR Health switch force-cancelled');
    return { cancelled: true, wasRunning, rollbackAdvice };
  }

  // ── Zombie cleanup (observability) ─────────────────────────────────

  private cleanupZombies(): void {
    for (const orgId of this.scanInProgress.keys()) {
      const startTime = this.scanInProgress.get(orgId);
      if (!startTime) continue;
      if (Date.now() - startTime > this.LOCK_TTL_MS) {
        this.scanInProgress.delete(orgId);
        logger.warn({ orgId, elapsed: Date.now() - startTime }, 'Cleaned zombie scan lock');
      }
    }
    for (const orgId of this.switchInProgress.keys()) {
      const startTime = this.switchInProgress.get(orgId);
      if (!startTime) continue;
      if (Date.now() - startTime > this.LOCK_TTL_MS) {
        this.switchInProgress.delete(orgId);
        logger.warn({ orgId, elapsed: Date.now() - startTime }, 'Cleaned zombie switch lock');
      }
    }
  }

  // ── Scan: core execution ───────────────────────────────────────────

  private async executeScan(
    orgId: string,
    repoFullName: string,
    onProgress?: (scanned: number, total: number, currentPr?: { number: number; title: string }) => void,
  ): Promise<ScanResult> {
    onProgress?.(0, 0);

    // Phase: fetching_prs
    const currentScanState = await this.scanState.get(orgId);
    if (currentScanState) {
      currentScanState.phase = 'fetching_prs';
      await this.scanState.set(orgId, currentScanState);
    }

    let prs: Array<Record<string, unknown>>;
    try {
      prs = (await this.integrationsService.fetchData(
        orgId,
        'github',
        'repo.pull_requests',
        { repo: repoFullName },
      )) as Array<Record<string, unknown>>;
    } catch (err: unknown) {
      const msg = (err as Error).message ?? '';
      if (msg.includes('401') || msg.includes('Bad credentials')) {
        throw new AppException({ code: 'SESSION_EXPIRED', message: 'GitHub token expired or invalid. Please reconnect GitHub.', status: HttpStatus.UNAUTHORIZED, recoverable: false });
      }
      if (msg.includes('404')) {
        throw new AppException({ code: 'NOT_FOUND', message: `Repository "${repoFullName}" not found or not accessible.`, status: HttpStatus.NOT_FOUND, recoverable: false });
      }
      if (msg.includes('403') || msg.includes('rate limit')) {
        throw new AppException({ code: 'RATE_LIMITED', message: 'GitHub API rate limit reached. Please try again in a few minutes.', status: HttpStatus.TOO_MANY_REQUESTS });
      }
      throw new AppException({ code: 'SERVICE_UNAVAILABLE', message: 'Failed to connect to GitHub. Please try again.', status: HttpStatus.BAD_GATEWAY });
    }

    if (prs.length === 0) {
      return { repo: repoFullName, totalPrs: 0, findings: [], score: 100, scannedAt: new Date().toISOString(), empty: true };
    }

    // Phase: analyzing
    const analyzingState = await this.scanState.get(orgId);
    if (analyzingState) {
      analyzingState.phase = 'analyzing';
      await this.scanState.set(orgId, analyzingState);
    }
    onProgress?.(0, prs.length);

    const allFindings: Finding[] = [];
    const BATCH_SIZE = 10;
    let scannedSoFar = 0;
    let fileFailures = 0;
    const scanStart = Date.now();

    try {
      for (let i = 0; i < prs.length; i += BATCH_SIZE) {
        if (this.cancelledScans.has(orgId)) {
          this.cancelledScans.delete(orgId);
          break;
        }
        if (Date.now() - scanStart > this.SCAN_TIMEOUT_MS) {
          break;
        }

        const batch = prs.slice(i, i + BATCH_SIZE);
        const fileResults = await Promise.allSettled(
          batch.map((pr) =>
            this.integrationsService.fetchData(orgId, 'github', 'pr.files', {
              repo: repoFullName,
              prNumber: pr.number as number,
            }),
          ),
        );

        for (let j = 0; j < batch.length; j++) {
          const pr = batch[j];
          const prNum = pr.number as number;
          const prTitle = pr.title as string;
          const author = pr.author as string;
          const age = pr.age as number;
          const linesChanged = pr.linesChanged as number;
          const url = pr.url as string;
          let prHasIssue = false;

          onProgress?.(scannedSoFar, prs.length, { number: prNum, title: prTitle });

          if (age > 7) {
            allFindings.push({ prNumber: prNum, prTitle, author, rule: 'stale_pr', severity: 'warning', detail: `Open for ${age} days`, value: age, url });
            prHasIssue = true;
          }

          if (linesChanged > 500) {
            allFindings.push({ prNumber: prNum, prTitle, author, rule: 'oversized_pr', severity: 'warning', detail: `${linesChanged} lines changed`, value: linesChanged, url });
            prHasIssue = true;
          }

          const fileResult = fileResults[j];
          if (fileResult.status === 'fulfilled') {
            const files = fileResult.value as string[];
            const hasTests = files.some((f) => /\.(test|spec)\./i.test(f));
            if (!hasTests) {
              allFindings.push({ prNumber: prNum, prTitle, author, rule: 'missing_tests', severity: 'warning', detail: 'No test files in diff', value: 0, url });
              prHasIssue = true;
            }
          } else {
            fileFailures++;
          }

          if (!prHasIssue) {
            allFindings.push({ prNumber: prNum, prTitle, author, rule: 'healthy', severity: 'ok', detail: 'All checks passed', value: null, url });
          }

          scannedSoFar++;
        }

        onProgress?.(scannedSoFar, prs.length);
      }
    } catch (err) {
      // Batch loop threw — persist partial results and re-throw
      if (allFindings.length > 0) {
        await this.upsertFindings(orgId, repoFullName, allFindings);
      }
      throw err;
    }

    const timedOut = Date.now() - scanStart > this.SCAN_TIMEOUT_MS;
    const totalPrs = prs.length;
    const partial = timedOut || fileFailures > 0 || scannedSoFar < totalPrs;
    let partialReason: string | undefined;
    if (timedOut) {
      partialReason = `Scan timed out after processing ${scannedSoFar} of ${totalPrs} PRs`;
      this.notificationTriggersQueue.add('partial-scan', {
        type: 'partial_scan',
        orgId,
        repo: repoFullName,
        scannedCount: scannedSoFar,
        totalCount: totalPrs,
      }, { attempts: 3, removeOnComplete: { count: 50 }, removeOnFail: { count: 10 } })
        .catch((err) => logger.error({ err, orgId }, 'Failed to queue partial scan notification'));
    } else if (fileFailures > 0) {
      partialReason = `${fileFailures} of ${totalPrs} PRs could not be fully checked`;
    }

    const uniqueIssues = new Map<string, number>();
    for (const f of allFindings) {
      if (f.severity !== 'warning') continue;
      const key = `${f.prNumber}:${f.rule}`;
      if (!uniqueIssues.has(key)) {
        uniqueIssues.set(key, SCORE_WEIGHTS[f.rule] ?? 1);
      }
    }
    const totalWeight = Array.from(uniqueIssues.values()).reduce((a, b) => a + b, 0);
    const maxPossibleWeight = (scannedSoFar || 1) * (3 + 2 + 2);
    const score = Math.round(Math.max(0, 100 - (totalWeight / maxPossibleWeight) * 100));

    await this.upsertFindings(orgId, repoFullName, allFindings);

    return {
      repo: repoFullName,
      totalPrs: scannedSoFar,
      findings: allFindings,
      score,
      scannedAt: new Date().toISOString(),
      empty: scannedSoFar === 0,
      partial: partial || undefined,
      partialReason,
    };
  }

  // ── Persistence ────────────────────────────────────────────────────

  private async upsertFindings(orgId: string, repo: string, newFindings: Finding[]) {
    const db = getDb();
    const now = new Date();

    const toUpsert = newFindings.filter((f) => f.severity !== 'ok');

    if (toUpsert.length > 0) {
      await db.transaction(async (tx) => {
        const CHUNK_SIZE = 20;
        for (let i = 0; i < toUpsert.length; i += CHUNK_SIZE) {
          const chunk = toUpsert.slice(i, i + CHUNK_SIZE);
          await Promise.all(
            chunk.map((f) =>
              tx
                .insert(findings)
                .values({
                  orgId,
                  repo,
                  prNumber: f.prNumber,
                  prTitle: f.prTitle,
                  author: f.author,
                  rule: f.rule,
                  severity: f.severity,
                  detail: f.detail,
                  value: f.value,
                  url: f.url,
                  status: 'active',
                  lastSeenAt: now,
                })
                .onConflictDoUpdate({
                  target: [findings.orgId, findings.repo, findings.prNumber, findings.rule],
                  set: {
                    lastSeenAt: now,
                    detail: f.detail,
                    value: f.value,
                    status: sql`CASE
                      WHEN ${findings.status} = 'snoozed' AND ${findings.snoozedUntil} > NOW()
                      THEN ${findings.status}
                      WHEN ${findings.status} = 'dismissed'
                      THEN ${findings.status}
                      ELSE 'active'
                    END`,
                    snoozedUntil: sql`CASE
                      WHEN ${findings.status} = 'snoozed' AND ${findings.snoozedUntil} > NOW()
                      THEN ${findings.snoozedUntil}
                      ELSE NULL
                    END`,
                    resolvedAt: null,
                  },
                }),
            ),
          );
        }
      });
    }

    await db
      .update(findings)
      .set({ status: 'resolved', resolvedAt: now })
      .where(and(eq(findings.orgId, orgId), eq(findings.repo, repo), eq(findings.status, 'active'), lt(findings.lastSeenAt, now)));

    await db
      .update(findings)
      .set({ status: 'resolved', resolvedAt: now, snoozedUntil: null })
      .where(and(eq(findings.orgId, orgId), eq(findings.repo, repo), eq(findings.status, 'snoozed'), lt(findings.snoozedUntil, now)));
  }

  async getLastCheckTime(orgId: string, repo: string): Promise<{ lastCheckedAt: string | null }> {
    const db = getDb();
    const [row] = await db
      .select({ lastCheckedAt: max(findings.lastSeenAt) })
      .from(findings)
      .where(and(eq(findings.orgId, orgId), eq(findings.repo, repo)));
    return { lastCheckedAt: row?.lastCheckedAt?.toISOString() ?? null };
  }

  private async enforceProtectedRepoLimit(orgId: string, orgPlan: PlanType) {
    const limit = PLAN_LIMITS[orgPlan].maxProtectedRepos;
    if (limit === -1) return;

    const db = getDb();
    const result = await db
      .select({ count: sql<number>`count(distinct ${rules.conditionConfig}->>'repo')::int` })
      .from(rules)
      .where(and(eq(rules.orgId, orgId), eq(rules.packId, PR_HEALTH_PACK_ID)));

    const count = result[0]?.count ?? 0;
    if (count >= limit) {
      throw new AppException({
        code: 'PLAN_LIMIT_EXCEEDED',
        message: `Your plan allows ${limit} protected repo${limit === 1 ? '' : 's'}. Upgrade for more.`,
        status: HttpStatus.FORBIDDEN,
        details: {
          resource: 'protectedRepos',
          currentCount: count,
          limit,
          nextTier: getNextTier(orgPlan),
          nextTierLimit: PLAN_LIMITS[getNextTier(orgPlan)].maxProtectedRepos,
        },
      });
    }
  }

  // ── Monitoring degradation ─────────────────────────────────────────

  private async markMonitoringDegraded(
    orgId: string,
    reason: string,
    targetRepo: string,
  ): Promise<void> {
    const db = getDb();
    await db
      .update(organizations)
      .set({
        prHealthDegradedAt: new Date(),
        prHealthDegradedReason: reason,
        prHealthDegradedTargetRepo: targetRepo,
        prHealthRecoveryAttempts: 0,
      })
      .where(eq(organizations.id, orgId));
  }

  private async clearMonitoringDegraded(orgId: string): Promise<void> {
    const db = getDb();
    await db
      .update(organizations)
      .set({
        prHealthDegradedAt: null,
        prHealthDegradedReason: null,
        prHealthDegradedTargetRepo: null,
        prHealthRecoveryAttempts: 0,
      })
      .where(eq(organizations.id, orgId));
  }

  async attemptAutoRecovery(orgId: string): Promise<{ recovered: boolean; reason?: string }> {
    const db = getDb();

    const [org] = await db.select({
      prHealthDegradedAt: organizations.prHealthDegradedAt,
      prHealthDegradedTargetRepo: organizations.prHealthDegradedTargetRepo,
      prHealthRecoveryAttempts: organizations.prHealthRecoveryAttempts,
      plan: organizations.plan,
    }).from(organizations).where(eq(organizations.id, orgId));

    if (!org?.prHealthDegradedAt) {
      return { recovered: false, reason: 'not_degraded' };
    }

    const packStatus = await this.getPackStatus(orgId);
    if (packStatus.activated) {
      try {
        await this.clearMonitoringDegraded(orgId);
      } catch (err) {
        logger.error({ orgId, err: String(err) },
          'Failed to clear degraded state after confirmed recovery — org may remain stuck as degraded');
      }
      return { recovered: false, reason: 'already_recovered' };
    }

    if (org.prHealthRecoveryAttempts >= PrHealthService.MAX_RECOVERY_ATTEMPTS) {
      return { recovered: false, reason: 'max_attempts_reached' };
    }

    const targetRepo = org.prHealthDegradedTargetRepo;

    if (!targetRepo) {
      return { recovered: false, reason: 'no_target_repo' };
    }

    try {
      await this.activatePack(orgId, targetRepo, org.plan as PlanType);

      try {
        await db.update(organizations).set({
          prHealthRecoveryAttempts: sql`${organizations.prHealthRecoveryAttempts} + 1`,
          prHealthLastRecoveryAt: new Date(),
        }).where(eq(organizations.id, orgId));
      } catch (dbErr) {
        logger.error({ orgId, err: String(dbErr) }, 'Failed to increment recovery counter after success');
      }

      logger.info({ orgId, targetRepo }, 'Auto-recovery succeeded — monitoring restored');
      this.eventEmitter.emit('system.recovered', { orgId });
      return { recovered: true };
    } catch (err) {
      let actualCount = org.prHealthRecoveryAttempts + 1;
      try {
        await db.update(organizations).set({
          prHealthRecoveryAttempts: sql`${organizations.prHealthRecoveryAttempts} + 1`,
          prHealthLastRecoveryAt: new Date(),
        }).where(eq(organizations.id, orgId));

        const [updated] = await db.select({ attempts: organizations.prHealthRecoveryAttempts })
          .from(organizations).where(eq(organizations.id, orgId)).limit(1);
        actualCount = updated?.attempts ?? actualCount;
      } catch (dbErr) {
        logger.error({ orgId, err: String(dbErr) }, 'Failed to increment recovery counter after failure');
      }

      logger.warn(
        { orgId, targetRepo, err: String(err), attempt: actualCount },
        'Auto-recovery attempt failed',
      );

      if (actualCount >= PrHealthService.MAX_RECOVERY_ATTEMPTS) {
        this.eventEmitter.emit('system.degraded', {
          orgId,
          type: 'pr-health-recovery-exhausted',
          message: `Auto-recovery exhausted after ${actualCount} attempts. Manual intervention required for repo ${targetRepo}.`,
        });
      }

      return { recovered: false, reason: `activation_failed: ${(err as Error).message}` };
    }
  }

  async getDegradedOrgs() {
    const db = getDb();
    return db
      .select({
        id: organizations.id,
        name: organizations.name,
        slug: organizations.slug,
        plan: organizations.plan,
        degradedAt: organizations.prHealthDegradedAt,
        degradedReason: organizations.prHealthDegradedReason,
        targetRepo: organizations.prHealthDegradedTargetRepo,
        recoveryAttempts: organizations.prHealthRecoveryAttempts,
        lastRecoveryAt: organizations.prHealthLastRecoveryAt,
      })
      .from(organizations)
      .where(isNotNull(organizations.prHealthDegradedAt))
      .orderBy(organizations.prHealthDegradedAt)
      .limit(500);
  }

  async retryRecovery(orgId: string): Promise<{ status: 'success' | 'failed' | 'checking' }> {
    const db = getDb();
    await db.update(organizations).set({
      prHealthRecoveryAttempts: 0,
    }).where(eq(organizations.id, orgId));

    const result = await this.attemptAutoRecovery(orgId);
    if (result.recovered) return { status: 'success' };
    if (result.reason === 'not_degraded' || result.reason === 'already_recovered') return { status: 'success' };
    return { status: 'failed' };
  }

  async activatePack(orgId: string, repoFullName: string, orgPlan: PlanType) {
    await this.enforceProtectedRepoLimit(orgId, orgPlan);

    const liveRules = Object.values(PR_HEALTH_RULES)
      .filter((r) => r.status === 'live')
      .map((r) => r.yaml(repoFullName));

    const result = await this.rulesService.activatePack(orgId, PR_HEALTH_PACK_ID, liveRules, orgPlan);

    await this.clearMonitoringDegraded(orgId).catch((err) => {
      logger.warn({ orgId, err: String(err) }, 'Failed to clear degraded state after activation');
    });

    return result;
  }

  async deactivatePack(orgId: string) {
    return this.rulesService.deactivatePack(orgId, PR_HEALTH_PACK_ID);
  }

  async getPackStatus(orgId: string) {
    const db = getDb();

    const [packRules, [org]] = await Promise.all([
      db.select({
        id: rules.id,
        name: rules.name,
        packId: rules.packId,
        mode: rules.mode,
        triggerType: rules.triggerType,
        conditionConfig: rules.conditionConfig,
        createdAt: rules.createdAt,
      })
        .from(rules)
        .where(and(eq(rules.orgId, orgId), eq(rules.packId, PR_HEALTH_PACK_ID))),
      db.select({
        prHealthDegradedAt: organizations.prHealthDegradedAt,
        prHealthDegradedReason: organizations.prHealthDegradedReason,
        prHealthRecoveryAttempts: organizations.prHealthRecoveryAttempts,
        prHealthLastRecoveryAt: organizations.prHealthLastRecoveryAt,
      })
        .from(organizations)
        .where(eq(organizations.id, orgId)),
    ]);

    const activated = packRules.length > 0;
    const degraded = !!org?.prHealthDegradedAt;

    let monitoringStatus: 'active' | 'broken' | 'inactive';
    if (degraded) {
      monitoringStatus = 'broken';
    } else if (activated) {
      monitoringStatus = 'active';
    } else {
      monitoringStatus = 'inactive';
    }

    const [lastScanState, lastSwitchState] = await Promise.all([
      this.scanState.get(orgId),
      this.switchState.get(orgId),
    ]);

    return {
      activated,
      rules: packRules,
      repo: this.extractConditionRepo(packRules[0]?.conditionConfig),
      activatedAt: packRules[0]?.createdAt ?? null,
      monitoringStatus,
      degradedAt: org?.prHealthDegradedAt ?? null,
      degradedReason: org?.prHealthDegradedReason ?? null,
      recoveryAttempts: org?.prHealthRecoveryAttempts ?? 0,
      lastRecoveryAt: org?.prHealthLastRecoveryAt ?? null,
      lastScanStatus: lastScanState?.status ?? null,
      lastScanStartedAt: lastScanState?.startedAt ? new Date(lastScanState.startedAt).toISOString() : null,
      lastScanCompletedAt: lastScanState?.completedAt ? new Date(lastScanState.completedAt).toISOString() : null,
      lastSwitchStatus: lastSwitchState?.status ?? null,
      lastSwitchStartedAt: lastSwitchState?.startedAt ? new Date(lastSwitchState.startedAt).toISOString() : null,
    };
  }

  private extractConditionRepo(config: unknown): string | null {
    if (config == null || typeof config !== 'object' || Array.isArray(config)) return null;
    const repo = (config as Record<string, unknown>).repo;
    return typeof repo === 'string' ? repo : null;
  }

  async getHealthScore(orgId: string, repoFullName: string) {
    const db = getDb();

    const breakdownRows = await db
      .select({
        rule: findings.rule,
        count: sql<number>`count(*)::int`,
      })
      .from(findings)
      .where(
        and(
          eq(findings.orgId, orgId),
          eq(findings.repo, repoFullName),
          eq(findings.status, 'active'),
        ),
      )
      .groupBy(findings.rule);

    const breakdown = { stale: 0, oversized: 0, missingTests: 0 };
    let totalIssues = 0;
    for (const row of breakdownRows) {
      if (row.rule === 'stale_pr') breakdown.stale = row.count;
      else if (row.rule === 'oversized_pr') breakdown.oversized = row.count;
      else if (row.rule === 'missing_tests') breakdown.missingTests = row.count;
      totalIssues += row.count;
    }

    const totalWeight = breakdown.stale * 3 + breakdown.oversized * 2 + breakdown.missingTests * 2;

    const [{ totalPrs }] = await db
      .select({
        totalPrs: sql<number>`count(DISTINCT ${findings.prNumber})::int`,
      })
      .from(findings)
      .where(
        and(
          eq(findings.orgId, orgId),
          eq(findings.repo, repoFullName),
        ),
      );

    const effectiveTotalPrs = totalPrs || 1;
    const maxWeight = effectiveTotalPrs * 7;
    const score = Math.round(Math.max(0, 100 - (totalWeight / maxWeight) * 100));

    const [lastScan] = await db
      .select({ scannedAt: findings.lastSeenAt })
      .from(findings)
      .where(and(eq(findings.orgId, orgId), eq(findings.repo, repoFullName), eq(findings.status, 'active')))
      .orderBy(desc(findings.lastSeenAt))
      .limit(1);

    return {
      score,
      totalPrs: effectiveTotalPrs,
      issues: totalIssues,
      scannedAt: lastScan?.scannedAt?.toISOString() ?? null,
      breakdown,
    };
  }

  async snoozeFinding(orgId: string, findingId: string, days: number) {
    const db = getDb();
    await db
      .update(findings)
      .set({ status: 'snoozed', snoozedUntil: new Date(Date.now() + days * TIME_MS.ONE_DAY) })
      .where(and(eq(findings.id, findingId), eq(findings.orgId, orgId)));
  }

  async dismissFinding(orgId: string, findingId: string) {
    const db = getDb();
    await db
      .update(findings)
      .set({ status: 'dismissed' })
      .where(and(eq(findings.id, findingId), eq(findings.orgId, orgId)));
  }

  async wakeFinding(orgId: string, findingId: string) {
    const db = getDb();
    await db
      .update(findings)
      .set({ status: 'active', snoozedUntil: null })
      .where(and(eq(findings.id, findingId), eq(findings.orgId, orgId)));
  }

  async getSnoozedFindings(orgId: string, options?: { limit?: number; offset?: number }) {
    const db = getDb();
    const limit = options?.limit ?? 200;
    const offset = options?.offset ?? 0;

    const data = await db
      .select({
        id: findings.id,
        repo: findings.repo,
        prNumber: findings.prNumber,
        prTitle: findings.prTitle,
        author: findings.author,
        rule: findings.rule,
        severity: findings.severity,
        detail: findings.detail,
        value: findings.value,
        url: findings.url,
        status: findings.status,
        lastSeenAt: findings.lastSeenAt,
        snoozedUntil: findings.snoozedUntil,
      })
      .from(findings)
      .where(and(eq(findings.orgId, orgId), eq(findings.status, 'snoozed'), gt(findings.snoozedUntil, new Date())))
      .orderBy(findings.snoozedUntil)
      .limit(limit)
      .offset(offset);

    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(findings)
      .where(and(eq(findings.orgId, orgId), eq(findings.status, 'snoozed'), gt(findings.snoozedUntil, new Date())));

    return { data, total };
  }

  async getActiveFindings(orgId: string, repo: string, options?: { limit?: number; offset?: number }) {
    const db = getDb();
    const limit = options?.limit ?? 200;
    const offset = options?.offset ?? 0;

    const data = await db
      .select({
        id: findings.id,
        repo: findings.repo,
        prNumber: findings.prNumber,
        prTitle: findings.prTitle,
        author: findings.author,
        rule: findings.rule,
        severity: findings.severity,
        detail: findings.detail,
        value: findings.value,
        url: findings.url,
        status: findings.status,
        lastSeenAt: findings.lastSeenAt,
      })
      .from(findings)
      .where(and(eq(findings.orgId, orgId), eq(findings.repo, repo), eq(findings.status, 'active')))
      .orderBy(findings.lastSeenAt)
      .limit(limit)
      .offset(offset);

    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(findings)
      .where(and(eq(findings.orgId, orgId), eq(findings.repo, repo), eq(findings.status, 'active')));

    return { data, total };
  }

  async updateRuleThreshold(orgId: string, ruleId: string, value: number) {
    const db = getDb();
    const [rule] = await db
      .select()
      .from(rules)
      .where(and(eq(rules.id, ruleId), eq(rules.orgId, orgId), eq(rules.packId, PR_HEALTH_PACK_ID)));

    if (!rule) throw new AppException({ code: 'NOT_FOUND', message: 'Pack rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const yaml = rule.yamlSource;
    const updatedYaml = yaml.replace(
      /^(\s*value:\s*).+$/m,
      `$1${value}`,
    );

    const parsed = this.parser.parseOne(updatedYaml);

    await db
      .update(rules)
      .set({
        yamlSource: updatedYaml,
        parsedRule: parsed,
        conditionConfig: parsed.condition ?? null,
        updatedAt: new Date(),
      })
      .where(eq(rules.id, ruleId));

    return { id: ruleId, threshold: value };
  }
}
