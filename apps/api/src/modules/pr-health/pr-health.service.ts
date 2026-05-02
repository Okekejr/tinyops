import { Injectable, HttpStatus } from '@nestjs/common';
import { getDb, findings, rules, organizations } from '@tinyops/db';
import { eq, and, lt, isNotNull } from 'drizzle-orm';
import {
  PR_HEALTH_PACK_ID,
  PR_HEALTH_RULES,
  SCORE_WEIGHTS,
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

@Injectable()
export class PrHealthService {
  private switchCooldowns = new Map<string, { at: number; previousRepo: string }>();
  private readonly SWITCH_COOLDOWN_MS = 5 * 60 * 1000;
  private readonly UNDO_WINDOW_MS = 30 * 1000;

  // Async switch-repo state
  private switchStateMap = new Map<string, {
    switchId: string;
    targetRepo: string;
    status: 'running' | 'completed' | 'failed';
    phase: SwitchPhase;
    progress: SwitchProgress | null;
    result?: ScanResult;
    error?: string;
    completedAt?: number;
    actorId?: string;
    details?: Record<string, unknown>;
  }>();
  private switchInProgress = new Set<string>();
  private switchCleanupTimers = new Map<string, ReturnType<typeof setTimeout>>();

  // Async scan state
  private scanStateMap = new Map<string, {
    scanId: string;
    status: 'running' | 'completed' | 'failed';
    phase: PrScanPhase;
    progress: PrScanProgress | null;
    result?: ScanResult;
    error?: string;
    partial?: boolean;
    partialReason?: string;
    completedAt?: number;
  }>();
  private scanInProgress = new Set<string>();
  private scanCleanupTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly SCAN_TIMEOUT_MS = 90_000;

  constructor(
    private readonly integrationsService: IntegrationsService,
    private readonly rulesService: RulesService,
    private readonly parser: RuleParserService,
    private readonly eventEmitter: EventEmitter2,
    private readonly auditWriter: AuditWriterService,
  ) {}

  // ── Switch-repo: cooldown ──────────────────────────────────────────

  private enforceSwitchCooldown(orgId: string, targetRepo: string): void {
    const now = Date.now();
    if (this.switchCooldowns.size > 100) {
      for (const [key, entry] of this.switchCooldowns) {
        if (now - entry.at > this.SWITCH_COOLDOWN_MS) this.switchCooldowns.delete(key);
      }
    }

    const last = this.switchCooldowns.get(orgId);
    if (!last) return;
    const elapsed = now - last.at;
    if (elapsed >= this.SWITCH_COOLDOWN_MS) {
      this.switchCooldowns.delete(orgId);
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

  getCooldownState(orgId: string): { active: boolean; remainingMs: number } {
    const entry = this.switchCooldowns.get(orgId);
    if (!entry) return { active: false, remainingMs: 0 };
    const elapsed = Date.now() - entry.at;
    if (elapsed >= this.SWITCH_COOLDOWN_MS) {
      this.switchCooldowns.delete(orgId);
      return { active: false, remainingMs: 0 };
    }
    return { active: true, remainingMs: this.SWITCH_COOLDOWN_MS - elapsed };
  }

  // ── Switch-repo: fire-and-forget ───────────────────────────────────

  startSwitch(orgId: string, newRepo: string, plan: PlanType, actorId: string): { switchId: string; status: 'running' } {
    if (this.switchInProgress.has(orgId)) {
      return { switchId: orgId, status: 'running' };
    }

    this.enforceSwitchCooldown(orgId, newRepo);

    if (!/^[\w.-]+\/[\w.-]+$/.test(newRepo)) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Invalid repository format. Expected owner/repo.', status: HttpStatus.BAD_REQUEST });
    }

    this.switchStateMap.set(orgId, {
      switchId: orgId,
      targetRepo: newRepo,
      status: 'running',
      phase: 'validating',
      progress: null,
      actorId,
    });
    this.switchInProgress.add(orgId);
    clearTimeout(this.switchCleanupTimers.get(orgId));

    this.executeSwitch(orgId, newRepo, plan, actorId)
      .then((result) => {
        const state = this.switchStateMap.get(orgId);
        if (state) {
          state.status = 'completed';
          state.phase = 'complete';
          state.result = result;
          state.completedAt = Date.now();
        }
      })
      .catch((err) => {
        const state = this.switchStateMap.get(orgId);
        if (state) {
          state.status = 'failed';
          state.phase = 'failed';
          state.error = err.message ?? 'Switch failed';
          state.details = err.errorDetails ?? undefined;
          state.completedAt = Date.now();
        }
        this.switchCooldowns.delete(orgId);
      })
      .finally(() => {
        this.switchInProgress.delete(orgId);
        const timer = setTimeout(() => {
          const state = this.switchStateMap.get(orgId);
          if (state && state.status !== 'running') {
            this.switchStateMap.delete(orgId);
          }
          this.switchCleanupTimers.delete(orgId);
        }, 60_000);
        this.switchCleanupTimers.set(orgId, timer);
      });

    return { switchId: orgId, status: 'running' };
  }

  getSwitchState(orgId: string): SwitchStatusResponse | null {
    const state = this.switchStateMap.get(orgId);
    if (!state) return null;
    return {
      switchId: state.switchId,
      targetRepo: state.targetRepo,
      status: state.status,
      phase: state.phase,
      progress: state.progress,
      result: state.result,
      error: state.error,
      details: state.details,
    };
  }

  private async executeSwitch(orgId: string, newRepo: string, plan: PlanType, actorId: string): Promise<ScanResult> {
    const updatePhase = (phase: SwitchPhase) => {
      const state = this.switchStateMap.get(orgId);
      if (state) state.phase = phase;
    };

    // Phase: validating
    const currentStatus = await this.getPackStatus(orgId);
    const previousRepo = currentStatus.repo as string | null;
    this.switchCooldowns.set(orgId, { at: Date.now(), previousRepo: previousRepo ?? newRepo });

    try {
      await this.integrationsService.fetchData(orgId, 'github', 'repo.open_issues', { repo: newRepo });
    } catch {
      this.switchCooldowns.delete(orgId);
      throw new AppException({ code: 'NOT_FOUND', message: `Repository "${newRepo}" not found or not accessible.`, status: HttpStatus.NOT_FOUND, recoverable: false });
    }

    // Phase: deactivating
    updatePhase('deactivating');
    await this.deactivatePack(orgId);

    // Phase: activating
    updatePhase('activating');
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

      this.switchCooldowns.delete(orgId);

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

    // Phase: scanning — wait for any in-progress standalone scan to finish first
    if (this.scanInProgress.has(orgId)) {
      try {
        await new Promise<void>((resolve) => {
          const check = () => {
            if (!this.scanInProgress.has(orgId)) { resolve(); return; }
            setTimeout(check, 500);
          };
          check();
        });
      } catch { /* proceed with our own scan */ }
    }

    updatePhase('scanning');
    const state = this.switchStateMap.get(orgId);
    if (state) {
      state.progress = { phase: 'scanning', scanProgress: { scanned: 0, total: 0 } };
    }

    const onProgress = (scanned: number, total: number) => {
      const s = this.switchStateMap.get(orgId);
      if (s?.progress) {
        s.progress.scanProgress = { scanned, total };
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

  startScan(orgId: string, repo: string): { scanId: string; status: 'running' } {
    if (this.scanInProgress.has(orgId)) {
      return { scanId: orgId, status: 'running' };
    }

    this.scanStateMap.set(orgId, {
      scanId: orgId,
      status: 'running',
      phase: 'connecting',
      progress: null,
    });
    this.scanInProgress.add(orgId);
    clearTimeout(this.scanCleanupTimers.get(orgId));

    const onProgress = (scanned: number, total: number, currentPr?: { number: number; title: string }) => {
      const state = this.scanStateMap.get(orgId);
      if (state) state.progress = { scanned, total, currentPr };
    };

    this.executeScan(orgId, repo, onProgress)
      .then((result) => {
        const state = this.scanStateMap.get(orgId);
        if (state) {
          state.status = 'completed';
          state.phase = 'complete';
          state.result = result;
          if (result.partial) {
            state.partial = true;
            state.partialReason = result.partialReason;
          }
          state.completedAt = Date.now();
        }
      })
      .catch((err) => {
        const state = this.scanStateMap.get(orgId);
        if (state) {
          state.status = 'failed';
          state.phase = 'failed';
          state.error = err.message ?? 'Scan failed';
          state.completedAt = Date.now();
        }
      })
      .finally(() => {
        this.scanInProgress.delete(orgId);
        const timer = setTimeout(() => {
          const state = this.scanStateMap.get(orgId);
          if (state && state.status !== 'running') {
            this.scanStateMap.delete(orgId);
          }
          this.scanCleanupTimers.delete(orgId);
        }, 60_000);
        this.scanCleanupTimers.set(orgId, timer);
      });

    return { scanId: orgId, status: 'running' };
  }

  getScanState(orgId: string): PrScanStatusResponse | null {
    const state = this.scanStateMap.get(orgId);
    if (!state) return null;
    return {
      scanId: state.scanId,
      status: state.status,
      phase: state.phase,
      progress: state.progress,
      result: state.result,
      error: state.error,
      partial: state.partial,
      partialReason: state.partialReason,
    };
  }

  async scanRepository(orgId: string, repo: string): Promise<ScanResult> {
    const { status } = this.startScan(orgId, repo);
    if (status === 'running') {
      const start = Date.now();
      const TIMEOUT = this.SCAN_TIMEOUT_MS + 30_000; // backend timeout + buffer
      return new Promise((resolve, reject) => {
        const check = () => {
          if (Date.now() - start > TIMEOUT) {
            reject(new Error('Scan timed out'));
            return;
          }
          const state = this.scanStateMap.get(orgId);
          if (!state || state.status === 'running') {
            setTimeout(check, 500);
            return;
          }
          if (state.status === 'completed' && state.result) resolve(state.result);
          else reject(new Error(state?.error ?? 'Scan failed'));
        };
        check();
      });
    }
    throw new Error('Unexpected scan state');
  }

  // ── Scan: core execution ───────────────────────────────────────────

  private async executeScan(
    orgId: string,
    repoFullName: string,
    onProgress?: (scanned: number, total: number, currentPr?: { number: number; title: string }) => void,
  ): Promise<ScanResult> {
    onProgress?.(0, 0);

    // Phase: fetching_prs
    const scanState = this.scanStateMap.get(orgId);
    if (scanState) scanState.phase = 'fetching_prs';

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
    if (scanState) scanState.phase = 'analyzing';
    onProgress?.(0, prs.length);

    const allFindings: Finding[] = [];
    const BATCH_SIZE = 10;
    let scannedSoFar = 0;
    let fileFailures = 0;
    const scanStart = Date.now();

    try {
      for (let i = 0; i < prs.length; i += BATCH_SIZE) {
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
                    status: 'active',
                    snoozedUntil: null,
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
  }

  // ── Unchanged methods ──────────────────────────────────────────────

  async shouldAlert(orgId: string, repo: string, prNumber: number, rule: string): Promise<boolean> {
    const db = getDb();
    const [finding] = await db
      .select()
      .from(findings)
      .where(and(eq(findings.orgId, orgId), eq(findings.repo, repo), eq(findings.prNumber, prNumber), eq(findings.rule, rule)));

    if (!finding) return true;
    if (finding.status === 'snoozed' && finding.snoozedUntil && finding.snoozedUntil > new Date()) return false;
    if (finding.status === 'dismissed') return false;
    if (finding.lastAlertedAt) {
      const cooldownMs = 24 * 60 * 60 * 1000;
      if (Date.now() - finding.lastAlertedAt.getTime() < cooldownMs) return false;
    }
    return true;
  }

  async activatePack(orgId: string, repoFullName: string, orgPlan: PlanType) {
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

  async getPackStatus(orgId: string) {
    const db = getDb();

    const [packRules, [org]] = await Promise.all([
      db.select()
        .from(rules)
        .where(and(eq(rules.orgId, orgId), eq(rules.packId, PR_HEALTH_PACK_ID))),
      db.select({
        prHealthDegradedAt: organizations.prHealthDegradedAt,
        prHealthDegradedReason: organizations.prHealthDegradedReason,
        prHealthRecoveryAttempts: organizations.prHealthRecoveryAttempts,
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

    return {
      activated,
      rules: packRules,
      repo: (packRules[0]?.conditionConfig as Record<string, unknown>)?.repo ?? null,
      activatedAt: packRules[0]?.createdAt ?? null,
      monitoringStatus,
      degradedAt: org?.prHealthDegradedAt ?? null,
      degradedReason: org?.prHealthDegradedReason ?? null,
      recoveryAttempts: org?.prHealthRecoveryAttempts ?? 0,
    };
  }

  private static readonly MAX_RECOVERY_ATTEMPTS = 3;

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
      await this.clearMonitoringDegraded(orgId).catch(() => {});
      return { recovered: false, reason: 'already_recovered' };
    }

    if (org.prHealthRecoveryAttempts >= PrHealthService.MAX_RECOVERY_ATTEMPTS) {
      return { recovered: false, reason: 'max_attempts_reached' };
    }

    const targetRepo = org.prHealthDegradedTargetRepo;

    if (!targetRepo) {
      return { recovered: false, reason: 'no_target_repo' };
    }

    await db.update(organizations).set({
      prHealthRecoveryAttempts: org.prHealthRecoveryAttempts + 1,
    }).where(eq(organizations.id, orgId));

    try {
      await this.activatePack(orgId, targetRepo, org.plan as PlanType);
      logger.info({ orgId, targetRepo }, 'Auto-recovery succeeded — monitoring restored');

      this.eventEmitter.emit('system.recovered', { orgId });

      return { recovered: true };
    } catch (err) {
      logger.warn(
        { orgId, targetRepo, err: String(err), attempt: org.prHealthRecoveryAttempts + 1 },
        'Auto-recovery attempt failed',
      );

      if (org.prHealthRecoveryAttempts + 1 >= PrHealthService.MAX_RECOVERY_ATTEMPTS) {
        this.eventEmitter.emit('system.degraded', {
          orgId,
          type: 'pr-health-recovery-exhausted',
          message: `Auto-recovery exhausted after ${PrHealthService.MAX_RECOVERY_ATTEMPTS} attempts. Manual intervention required for repo ${targetRepo}.`,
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
      })
      .from(organizations)
      .where(isNotNull(organizations.prHealthDegradedAt));
  }

  async getHealthScore(orgId: string, repoFullName: string) {
    const db = getDb();
    const activeFindings = await db
      .select()
      .from(findings)
      .where(and(eq(findings.orgId, orgId), eq(findings.repo, repoFullName), eq(findings.status, 'active')));

    const stale = activeFindings.filter((f) => f.rule === 'stale_pr').length;
    const oversized = activeFindings.filter((f) => f.rule === 'oversized_pr').length;
    const missingTests = activeFindings.filter((f) => f.rule === 'missing_tests').length;

    const totalWeight = stale * 3 + oversized * 2 + missingTests * 2;
    const allFindings = await db
      .select({ prNumber: findings.prNumber })
      .from(findings)
      .where(and(eq(findings.orgId, orgId), eq(findings.repo, repoFullName)));
    const totalPrs = new Set(allFindings.map((f) => f.prNumber)).size || 1;
    const maxWeight = totalPrs * 7;
    const score = Math.round(Math.max(0, 100 - (totalWeight / maxWeight) * 100));

    const lastSeen =
      activeFindings.length > 0
        ? activeFindings.reduce((max, f) => (f.lastSeenAt > max ? f.lastSeenAt : max), activeFindings[0].lastSeenAt)
        : null;

    return {
      score,
      totalPrs,
      issues: activeFindings.length,
      scannedAt: lastSeen?.toISOString() ?? null,
      breakdown: { stale, oversized, missingTests },
    };
  }

  async snoozeFinding(orgId: string, findingId: string, days: number) {
    const db = getDb();
    await db
      .update(findings)
      .set({ status: 'snoozed', snoozedUntil: new Date(Date.now() + days * 86400000) })
      .where(and(eq(findings.id, findingId), eq(findings.orgId, orgId)));
  }

  async dismissFinding(orgId: string, findingId: string) {
    const db = getDb();
    await db
      .update(findings)
      .set({ status: 'dismissed' })
      .where(and(eq(findings.id, findingId), eq(findings.orgId, orgId)));
  }

  async getActiveFindings(orgId: string, repo: string) {
    const db = getDb();
    return db
      .select()
      .from(findings)
      .where(and(eq(findings.orgId, orgId), eq(findings.repo, repo), eq(findings.status, 'active')))
      .orderBy(findings.lastSeenAt);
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
