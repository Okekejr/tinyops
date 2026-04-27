import { Injectable, HttpException, NotFoundException } from '@nestjs/common';
import { getDb, findings, rules } from '@tinyops/db';
import { eq, and, lt } from 'drizzle-orm';
import { PR_HEALTH_PACK_ID, PR_HEALTH_RULES, SCORE_WEIGHTS, type PlanType } from '@tinyops/shared';
import { RuleParserService } from '../rules/rule-parser.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { RulesService } from '../rules/rules.service';

export interface Finding {
  prNumber: number;
  prTitle: string;
  author: string;
  rule: string;
  severity: 'warning' | 'ok';
  detail: string;
  value: number | null;
  url: string;
}

export interface ScanResult {
  repo: string;
  totalPrs: number;
  findings: Finding[];
  score: number;
  scannedAt: string;
  empty: boolean;
}

@Injectable()
export class PrHealthService {
  private switchCooldowns = new Map<string, { at: number; previousRepo: string }>();
  private readonly SWITCH_COOLDOWN_MS = 5 * 60 * 1000;
  private readonly UNDO_WINDOW_MS = 30 * 1000;

  constructor(
    private readonly integrationsService: IntegrationsService,
    private readonly rulesService: RulesService,
    private readonly parser: RuleParserService,
  ) {}

  private enforceSwitchCooldown(orgId: string, targetRepo: string): void {
    // Evict stale entries to prevent unbounded growth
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
    throw new HttpException(
      `You recently switched repos. To prevent GitHub rate limits, please wait ${remaining} seconds before switching again.`,
      429,
    );
  }

  async switchRepo(orgId: string, newRepo: string, plan: PlanType): Promise<ScanResult> {
    if (!/^[\w.-]+\/[\w.-]+$/.test(newRepo)) {
      throw new HttpException('Invalid repository format. Expected owner/repo.', 400);
    }

    this.enforceSwitchCooldown(orgId, newRepo);

    // Optimistic lock: record cooldown immediately to prevent concurrent switches.
    // Cleared on failure so the user can retry.
    const currentStatus = await this.getPackStatus(orgId);
    const previousRepo = currentStatus.repo as string | null;
    this.switchCooldowns.set(orgId, { at: Date.now(), previousRepo: previousRepo ?? newRepo });

    try {
      await this.integrationsService.fetchData(orgId, 'github', 'repo.open_issues', { repo: newRepo });
    } catch {
      this.switchCooldowns.delete(orgId);
      throw new HttpException(`Repository "${newRepo}" not found or not accessible.`, 404);
    }

    await this.deactivatePack(orgId);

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
      this.switchCooldowns.delete(orgId);
      throw new HttpException(
        rollbackSucceeded
          ? 'Something went wrong switching repos. Your previous monitoring has been restored.'
          : 'Something went wrong and we couldn\'t restore your previous monitoring. Please set up monitoring again for your preferred repo.',
        500,
      );
    }

    // Switch succeeded. Scan is best-effort — failure should not report switch as failed.
    try {
      return await this.scanRepository(orgId, newRepo);
    } catch {
      return {
        repo: newRepo,
        totalPrs: 0,
        findings: [],
        score: 100,
        scannedAt: new Date().toISOString(),
        empty: true,
      };
    }
  }

  async scanRepository(orgId: string, repoFullName: string): Promise<ScanResult> {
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
        throw new HttpException('GitHub token expired or invalid. Please reconnect GitHub.', 401);
      }
      if (msg.includes('404')) {
        throw new HttpException(`Repository "${repoFullName}" not found or not accessible.`, 404);
      }
      if (msg.includes('403') || msg.includes('rate limit')) {
        throw new HttpException('GitHub API rate limit reached. Please try again in a few minutes.', 429);
      }
      throw new HttpException('Failed to connect to GitHub. Please try again.', 502);
    }

    if (prs.length === 0) {
      return { repo: repoFullName, totalPrs: 0, findings: [], score: 100, scannedAt: new Date().toISOString(), empty: true };
    }

    const allFindings: Finding[] = [];
    const BATCH_SIZE = 10;

    for (let i = 0; i < prs.length; i += BATCH_SIZE) {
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
        }

        if (!prHasIssue) {
          allFindings.push({ prNumber: prNum, prTitle, author, rule: 'healthy', severity: 'ok', detail: 'All checks passed', value: null, url });
        }
      }
    }

    const totalPrs = prs.length;
    const uniqueIssues = new Map<string, number>();
    for (const f of allFindings) {
      if (f.severity !== 'warning') continue;
      const key = `${f.prNumber}:${f.rule}`;
      if (!uniqueIssues.has(key)) {
        uniqueIssues.set(key, SCORE_WEIGHTS[f.rule] ?? 1);
      }
    }
    const totalWeight = Array.from(uniqueIssues.values()).reduce((a, b) => a + b, 0);
    const maxPossibleWeight = totalPrs * (3 + 2 + 2);
    const score = Math.round(Math.max(0, 100 - (totalWeight / maxPossibleWeight) * 100));

    await this.upsertFindings(orgId, repoFullName, allFindings);

    return { repo: repoFullName, totalPrs, findings: allFindings, score, scannedAt: new Date().toISOString(), empty: false };
  }

  private async upsertFindings(orgId: string, repo: string, newFindings: Finding[]) {
    const db = getDb();
    const now = new Date();

    for (const f of newFindings) {
      if (f.severity === 'ok') continue;
      await db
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
        });
    }

    await db
      .update(findings)
      .set({ status: 'resolved', resolvedAt: now })
      .where(and(eq(findings.orgId, orgId), eq(findings.repo, repo), eq(findings.status, 'active'), lt(findings.lastSeenAt, now)));
  }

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

    if (!rule) throw new NotFoundException('Pack rule not found');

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
