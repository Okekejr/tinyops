import { Injectable, Inject, HttpStatus, OnModuleDestroy } from '@nestjs/common';
import { getDb, findings, rules } from '@tinyops/db';
import { eq, and, lt, max } from 'drizzle-orm';
import type IORedis from 'ioredis';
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
import { RuleParserService } from '../rules/rule-parser.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { RulesService } from '../rules/rules.service';
import { AppException } from '../../common/app-exception';
import { RedisStateStore } from '../../common/redis-state-store';

interface SwitchState {
  switchId: string;
  targetRepo: string;
  status: 'running' | 'completed' | 'failed';
  phase: SwitchPhase;
  progress: SwitchProgress | null;
  result?: ScanResult;
  error?: string;
  completedAt?: number;
}

interface ScanState {
  scanId: string;
  status: 'running' | 'completed' | 'failed';
  phase: PrScanPhase;
  progress: PrScanProgress | null;
  result?: ScanResult;
  error?: string;
  partial?: boolean;
  partialReason?: string;
  completedAt?: number;
}

interface CooldownEntry {
  at: number;
  previousRepo: string;
}

@Injectable()
export class PrHealthService implements OnModuleDestroy {
  private readonly SWITCH_COOLDOWN_MS = 5 * 60 * 1000;
  private readonly UNDO_WINDOW_MS = 30 * 1000;
  private readonly SCAN_TIMEOUT_MS = 90_000;
  private static readonly PROGRESS_FLUSH_MS = 1000;

  private readonly switchState: RedisStateStore<SwitchState>;
  private readonly scanState: RedisStateStore<ScanState>;
  private readonly cooldowns: RedisStateStore<CooldownEntry>;

  private switchInProgress = new Set<string>();
  private scanInProgress = new Set<string>();

  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly integrationsService: IntegrationsService,
    private readonly rulesService: RulesService,
    private readonly parser: RuleParserService,
  ) {
    this.switchState = new RedisStateStore<SwitchState>(redis, 'switch-state', 120);
    this.scanState = new RedisStateStore<ScanState>(redis, 'scan-state', 120);
    this.cooldowns = new RedisStateStore<CooldownEntry>(redis, 'cooldown', 300);
  }

  onModuleDestroy(): void {
    this.switchState.clear();
    this.scanState.clear();
    this.cooldowns.clear();
    this.switchInProgress.clear();
    this.scanInProgress.clear();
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

  async startSwitch(orgId: string, newRepo: string, plan: PlanType): Promise<{ switchId: string; status: 'running' }> {
    if (this.switchInProgress.has(orgId)) {
      return { switchId: orgId, status: 'running' };
    }

    await this.enforceSwitchCooldown(orgId, newRepo);

    if (!/^[\w.-]+\/[\w.-]+$/.test(newRepo)) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Invalid repository format. Expected owner/repo.', status: HttpStatus.BAD_REQUEST });
    }

    await this.switchState.set(orgId, {
      switchId: orgId,
      targetRepo: newRepo,
      status: 'running',
      phase: 'validating',
      progress: null,
    });
    this.switchInProgress.add(orgId);

    this.executeSwitch(orgId, newRepo, plan)
      .then(async (result) => {
        await this.switchState.set(orgId, {
          switchId: orgId,
          targetRepo: newRepo,
          status: 'completed',
          phase: 'complete',
          progress: null,
          result,
          completedAt: Date.now(),
        });
      })
      .catch(async (err) => {
        await this.switchState.set(orgId, {
          switchId: orgId,
          targetRepo: newRepo,
          status: 'failed',
          phase: 'failed',
          progress: null,
          error: err.message ?? 'Switch failed',
          completedAt: Date.now(),
        });
        await this.cooldowns.delete(orgId);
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
    return {
      switchId: state.switchId,
      targetRepo: state.targetRepo,
      status: state.status,
      phase: state.phase,
      progress: state.progress,
      result: state.result,
      error: state.error,
    };
  }

  private async executeSwitch(orgId: string, newRepo: string, plan: PlanType): Promise<ScanResult> {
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

    await updatePhase('deactivating');
    await this.deactivatePack(orgId);

    await updatePhase('activating');
    let rollbackSucceeded = false;
    try {
      await this.activatePack(orgId, newRepo, plan);
    } catch {
      if (previousRepo) {
        try {
          await this.activatePack(orgId, previousRepo, plan);
          rollbackSucceeded = true;
        } catch {
          // Rollback also failed
        }
      }
      await this.cooldowns.delete(orgId);
      throw new AppException({
        code: 'SERVICE_UNAVAILABLE',
        message: rollbackSucceeded
          ? 'Something went wrong switching repos. Your previous monitoring has been restored.'
          : 'Something went wrong and we couldn\'t restore your previous monitoring. Please set up monitoring again for your preferred repo.',
        status: HttpStatus.INTERNAL_SERVER_ERROR,
      });
    }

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

    await updatePhase('scanning');
    const state = await this.switchState.get(orgId);
    if (state) {
      state.progress = { phase: 'scanning', scanProgress: { scanned: 0, total: 0 } };
      await this.switchState.set(orgId, state);
    }

    let lastSwitchFlush = 0;
    const onProgress = (scanned: number, total: number) => {
      const now = Date.now();
      if (now - lastSwitchFlush >= PrHealthService.PROGRESS_FLUSH_MS) {
        lastSwitchFlush = now;
        this.switchState.get(orgId).then((s) => {
          if (s?.progress) {
            s.progress.scanProgress = { scanned, total };
            this.switchState.set(orgId, s);
          }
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

  async startScan(orgId: string, repo: string): Promise<{ scanId: string; status: 'running' }> {
    if (this.scanInProgress.has(orgId)) {
      return { scanId: orgId, status: 'running' };
    }

    await this.scanState.set(orgId, {
      scanId: orgId,
      status: 'running',
      phase: 'connecting',
      progress: null,
    });
    this.scanInProgress.add(orgId);

    let pendingProgress: PrScanProgress | null = null;
    let lastFlushAt = 0;

    const onProgress = (scanned: number, total: number, currentPr?: { number: number; title: string }) => {
      pendingProgress = { scanned, total, currentPr };
      const now = Date.now();
      if (now - lastFlushAt >= PrHealthService.PROGRESS_FLUSH_MS) {
        lastFlushAt = now;
        this.scanState.set(orgId, {
          scanId: orgId,
          status: 'running',
          phase: 'analyzing',
          progress: pendingProgress,
        });
      }
    };

    this.executeScan(orgId, repo, onProgress)
      .then(async (result) => {
        await this.scanState.set(orgId, {
          scanId: orgId,
          status: 'completed',
          phase: 'complete',
          progress: pendingProgress,
          result,
          partial: result.partial || undefined,
          partialReason: result.partialReason,
          completedAt: Date.now(),
        });
      })
      .catch(async (err) => {
        await this.scanState.set(orgId, {
          scanId: orgId,
          status: 'failed',
          phase: 'failed',
          progress: pendingProgress,
          error: err.message ?? 'Scan failed',
          completedAt: Date.now(),
        });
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
    const { status } = await this.startScan(orgId, repo);
    if (status === 'running') {
      const start = Date.now();
      const TIMEOUT = this.SCAN_TIMEOUT_MS + 30_000;
      let nullRetries = 0;
      while (true) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        if (Date.now() - start > TIMEOUT) throw new Error('Scan timed out');
        const state = await this.scanState.get(orgId);
        if (!state) {
          nullRetries++;
          if (nullRetries >= 3) throw new Error('Scan state lost');
          continue;
        }
        nullRetries = 0;
        if (state.status === 'completed' && state.result) return state.result;
        if (state.status === 'failed') throw new Error(state.error ?? 'Scan failed');
      }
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

  async getLastCheckTime(orgId: string, repo: string): Promise<{ lastCheckedAt: string | null }> {
    const db = getDb();
    const [row] = await db
      .select({ lastCheckedAt: max(findings.lastSeenAt) })
      .from(findings)
      .where(and(eq(findings.orgId, orgId), eq(findings.repo, repo)));
    return { lastCheckedAt: row?.lastCheckedAt?.toISOString() ?? null };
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

    return this.rulesService.activatePack(orgId, PR_HEALTH_PACK_ID, liveRules, orgPlan);
  }

  async deactivatePack(orgId: string) {
    return this.rulesService.deactivatePack(orgId, PR_HEALTH_PACK_ID);
  }

  async getPackStatus(orgId: string) {
    const db = getDb();
    const packRules = await db
      .select()
      .from(rules)
      .where(and(eq(rules.orgId, orgId), eq(rules.packId, PR_HEALTH_PACK_ID)));

    return {
      activated: packRules.length > 0,
      rules: packRules,
      repo: (packRules[0]?.conditionConfig as Record<string, unknown>)?.repo ?? null,
      activatedAt: packRules[0]?.createdAt ?? null,
    };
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
