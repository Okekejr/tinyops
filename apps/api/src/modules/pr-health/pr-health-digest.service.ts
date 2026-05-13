import { Injectable, Inject } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import type IORedis from 'ioredis';
import { getDb, rules, findings, organizations, users, orgMembers, notificationPreferences, notificationDeliveryLog, notifications } from '@tinyops/db';
import { eq, and, gt, desc, sql, inArray } from 'drizzle-orm';
import { PR_HEALTH_PACK_ID, SCORE_WEIGHTS, FAILED_OP_CATEGORIES, FAILED_OP_OPERATIONS, TIME_MS, parseConditionConfig } from '@tinyops/shared';
import { sendTemplateEmail } from '@tinyops/email';
import { appConfig } from '../../common/app-config';
import { NotificationsService } from '../notifications/notifications.service';
import { FailedOperationsService } from '../system/failed-operations.service';
import { logger } from '../../common/logger';
import { BATCH_SIZES, TIMEOUTS, DURATIONS } from '../../common/queue-config';
import { checkTimeoutWarning } from '../../common/timeout-warning';

const RULE_SEVERITY: Record<string, string> = {
  stale_pr: 'danger',
  oversized_pr: 'warning',
  missing_tests: 'warning',
};

const RULE_LABELS: Record<string, string> = {
  stale_pr: 'Stale PRs',
  oversized_pr: 'Oversized PRs',
  missing_tests: 'Missing Tests',
};

const WALL_CLOCK_MAX_MS = TIMEOUTS.DIGEST_WALL_CLOCK_MS;
const ORG_DIGEST_TIMEOUT_MS = TIMEOUTS.DIGEST_PER_ORG_MS;

function shuffleArray<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

@Injectable()
export class PrHealthDigestService {
  constructor(
    private readonly notificationsService: NotificationsService,
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly failedOpsService: FailedOperationsService,
    @InjectQueue('pr-health-digest') private readonly digestQueue: Queue,
  ) {}

  async sendDigestsForAllOrgs() {
    const startTime = Date.now();
    const db = getDb();
    const PAGE_SIZE = BATCH_SIZES.RULES_PAGE;
    let offset = 0;

    const orgRepoMap = new Map<string, string>();
    const MAX_ITERATIONS = BATCH_SIZES.MAX_ITERATIONS;
    let iterations = 0;

    while (true) {
      if (++iterations > MAX_ITERATIONS) {
        logger.error({ iterations, offset }, 'PR Health digest pagination exceeded MAX_ITERATIONS — aborting');
        break;
      }
      const batch = await db
        .select({ id: rules.id, orgId: rules.orgId, conditionConfig: rules.conditionConfig })
        .from(rules)
        .where(eq(rules.packId, PR_HEALTH_PACK_ID))
        .orderBy(rules.id)
        .limit(PAGE_SIZE)
        .offset(offset);

      if (batch.length === 0) break;

      for (const r of batch) {
        if (orgRepoMap.has(r.orgId)) continue;
        const ccResult = parseConditionConfig(r.conditionConfig, { ruleId: r.id, orgId: r.orgId });
        if (!ccResult.success) {
          logger.warn({ msg: 'PR health digest: skipping rule with invalid conditionConfig', ...ccResult.failure });
          continue;
        }
        const repo = ccResult.data.repo;
        if (repo) orgRepoMap.set(r.orgId, repo);
      }

      offset += PAGE_SIZE;
      if (batch.length < PAGE_SIZE) break;
    }

    const processed: string[] = [];
    const failed: string[] = [];

    const processingStartTime = Date.now();

    const orgEntries = shuffleArray([...orgRepoMap.entries()]);

    for (const orgId of orgRepoMap.keys()) {
      await this.redis?.set(`digest:processing:${orgId}`, Date.now().toString(), 'PX', TIMEOUTS.DIGEST_PROCESSING_TTL_MS);
    }

    for (const [orgId, repo] of orgEntries) {
      if (Date.now() - processingStartTime > WALL_CLOCK_MAX_MS) {
        const remaining = orgEntries.length - processed.length - failed.length;
        const skipped = orgEntries.slice(processed.length + failed.length);
        logger.warn(
          { processed: processed.length, failed: failed.length, remaining, elapsed: Date.now() - processingStartTime },
          'PR Health digest hit wall-clock timeout — stopping and requeueing remaining orgs',
        );
        for (const [skippedOrgId] of skipped) {
          await this.redis?.del(`digest:processing:${skippedOrgId}`);
        }
        await this.requeueSkippedOrgs(skipped);
        break;
      }

      let timer: ReturnType<typeof setTimeout> | null = null;
      const orgStart = Date.now();
      try {
        await Promise.race([
          this.sendDigestForOrg(orgId, repo),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('Digest timeout')), ORG_DIGEST_TIMEOUT_MS);
          }),
        ]);
        processed.push(orgId);
        checkTimeoutWarning('pr-health-digest-org', Date.now() - orgStart, ORG_DIGEST_TIMEOUT_MS, { orgId });
        await this.redis?.del(`digest:processing:${orgId}`);
      } catch (err) {
        const isTimeout = err instanceof Error && err.message === 'Digest timeout';
        logger.error({ orgId, err: String(err), isTimeout }, 'PR Health digest failed for org');
        failed.push(orgId);
        await this.redis?.del(`digest:processing:${orgId}`);

        if (isTimeout) {
          await this.recordDigestTimeout(orgId);
        }
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    const durationMs = Date.now() - startTime;
    logger.info(
      { processed: processed.length, failed: failed.length, durationMs },
      'PR Health digest run completed',
    );

    return { processed: processed.length, failed: failed.length };
  }

  async sendDigestForOrg(orgId: string, repo: string) {
    const db = getDb();

    const FINDINGS_LIMIT = BATCH_SIZES.FINDINGS_LIMIT;
    const activeFindings = await db
      .select()
      .from(findings)
      .where(and(eq(findings.orgId, orgId), eq(findings.repo, repo), eq(findings.status, 'active')))
      .orderBy(desc(findings.lastSeenAt))
      .limit(FINDINGS_LIMIT);

    const findingsOverflow = activeFindings.length === FINDINGS_LIMIT;
    if (findingsOverflow) {
      logger.warn({ orgId, repo, limit: FINDINGS_LIMIT }, 'Active findings query hit limit — digest may be incomplete');
    }

    const recentlyAlerted = activeFindings.length > 0 && activeFindings.every(
      (f) => f.lastAlertedAt && new Date(f.lastAlertedAt).getTime() > Date.now() - TIMEOUTS.DIGEST_RECENT_ALERT_MS,
    );
    if (recentlyAlerted) return;

    const oneDayAgo = new Date(Date.now() - TIME_MS.ONE_DAY);
    const resolvedRecently = await db
      .select()
      .from(findings)
      .where(and(
        eq(findings.orgId, orgId),
        eq(findings.repo, repo),
        eq(findings.status, 'resolved'),
        gt(findings.resolvedAt, oneDayAgo),
      ))
      .orderBy(desc(findings.resolvedAt))
      .limit(FINDINGS_LIMIT);

    const stale = activeFindings.filter((f) => f.rule === 'stale_pr').length;
    const oversized = activeFindings.filter((f) => f.rule === 'oversized_pr').length;
    const missingTests = activeFindings.filter((f) => f.rule === 'missing_tests').length;
    const totalWeight =
      stale * (SCORE_WEIGHTS.stale_pr ?? 3) +
      oversized * (SCORE_WEIGHTS.oversized_pr ?? 2) +
      missingTests * (SCORE_WEIGHTS.missing_tests ?? 2);
    const allPrNumbers = new Set([...activeFindings, ...resolvedRecently].map((f) => f.prNumber));
    const totalPrs = allPrNumbers.size || 1;
    const maxWeight = totalPrs * 7;
    const score = Math.round(Math.max(0, 100 - (totalWeight / maxWeight) * 100));

    const [org] = await db
      .select({ id: organizations.id, ownerId: organizations.ownerId, name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, orgId));
    if (!org) return;

    const resolvedCount = resolvedRecently.length;
    const subject = score < 70
      ? `PR Health: Score dropped to ${score}%. Action needed`
      : activeFindings.length > 0
        ? `PR Health: ${activeFindings.length} issue${activeFindings.length !== 1 ? 's' : ''} need attention (${score}%)`
        : `PR Health: All clear (${score}%)`;

    const displayIssues = activeFindings.slice(0, 5);
    const totalActiveCount = activeFindings.length;
    const isApproximate = findingsOverflow;
    const overflowCount = Math.max(0, totalActiveCount - 5);
    const overflowText = isApproximate
      ? `500+ total issues need attention`
      : `${overflowCount} more issues`;
    const dashboardLink = `${appConfig.frontendUrl}/dashboard/pr-health?repo=${encodeURIComponent(repo)}`;

    const mapIssue = (f: typeof activeFindings[number]) => ({
      title: `PR #${f.prNumber} ${f.prTitle ?? ''}`.trim(),
      detail: `${f.detail ?? ''}${f.author ? ` by ${f.author}` : ''}`.trim(),
      url: f.url || `https://github.com/${repo}/pull/${f.prNumber}`,
      severity: RULE_SEVERITY[f.rule] ?? 'warning',
    });

    const grouped = new Map<string, typeof displayIssues>();
    for (const f of displayIssues) {
      const group = grouped.get(f.rule) ?? [];
      group.push(f);
      grouped.set(f.rule, group);
    }

    const issueGroups = [...grouped.entries()].map(([rule, items]) => ({
      label: RULE_LABELS[rule] ?? rule,
      severity: RULE_SEVERITY[rule] ?? 'warning',
      issues: items.map(mapIssue),
    }));

    const MEMBERS_LIMIT = BATCH_SIZES.MEMBERS_LIMIT;
    const members = await db
      .select({ userId: orgMembers.userId, email: users.email, name: users.name, role: orgMembers.role })
      .from(orgMembers)
      .innerJoin(users, eq(users.id, orgMembers.userId))
      .where(eq(orgMembers.orgId, orgId))
      .limit(MEMBERS_LIMIT);

    if (members.length === 0) return;

    if (members.length === MEMBERS_LIMIT) {
      if (this.redis) {
        try {
          await this.redis.set(`digest-members-overflow:${orgId}`, 'true', 'EX', DURATIONS.ONE_DAY_SECONDS);
        } catch (err) {
          logger.warn({ orgId, err: String(err) }, 'Failed to store digest overflow flag in Redis');
        }
      }
      logger.error({ orgId, limit: MEMBERS_LIMIT }, 'Members query hit limit — some team members will not receive digest');
    }

    const memberPrefs = await db
      .select({
        userId: notificationPreferences.userId,
        emailEnabled: notificationPreferences.emailEnabled,
        emailFrequency: notificationPreferences.emailFrequency,
      })
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.orgId, orgId),
          eq(notificationPreferences.category, 'pr_health'),
        ),
      );

    const prefsMap = new Map(memberPrefs.map((p) => [p.userId, p]));

    let accuracyNote: string | null = null;
    if (this.redis) {
      try {
        const notified = await this.redis.get(`health-accuracy-fix-notified:${orgId}`);
        if (!notified) {
          accuracyNote = 'Health monitoring accuracy improved. Alert frequency may change as thresholds now reflect true system state.';
          await this.redis.set(`health-accuracy-fix-notified:${orgId}`, 'true', 'EX', 7776000);
        }
      } catch (err) {
        logger.warn({ orgId, err: String(err) }, 'Failed to check health accuracy fix flag');
      }
    }

    const EMAIL_BATCH_SIZE = BATCH_SIZES.EMAIL_BATCH;
    const eligibleMembers = members.filter((member) => {
      const pref = prefsMap.get(member.userId);
      const emailEnabled = pref?.emailEnabled ?? true;
      const emailFrequency = pref?.emailFrequency ?? 'daily_digest';
      return emailEnabled && emailFrequency === 'daily_digest' && member.email;
    });

    const successfulMembers: string[] = [];
    const failedMembers: Array<{ userId: string; email: string; role: string }> = [];

    for (let i = 0; i < eligibleMembers.length; i += EMAIL_BATCH_SIZE) {
      const batch = eligibleMembers.slice(i, i + EMAIL_BATCH_SIZE);
      const results = await Promise.allSettled(
        batch.map(async (member) => {
          let unsubscribeToken: string;
          try {
            unsubscribeToken = await this.notificationsService.getOrCreateUnsubscribeToken(
              member.userId,
              orgId,
            );
          } catch (err) {
            logger.warn({ userId: member.userId, orgId, err: String(err) }, 'Failed to generate unsubscribe token, skipping member');
            throw err;
          }

          const unsubscribeUrl = `${appConfig.frontendUrl}/unsubscribe/${unsubscribeToken}`;
          const apiBaseUrl = appConfig.apiUrl;
          const memberFreqOptions = {
            current: 'daily_digest' as const,
            immediateUrl: `${appConfig.frontendUrl}/unsubscribe/${unsubscribeToken}/confirm?category=pr_health&frequency=immediate`,
            digestUrl: `${appConfig.frontendUrl}/unsubscribe/${unsubscribeToken}/confirm?category=pr_health&frequency=daily_digest`,
            disableUrl: `${apiBaseUrl}/api/unsubscribe/${unsubscribeToken}/category/pr_health`,
          };

          await sendTemplateEmail({
            to: member.email!,
            subject,
            templateId: 'pr-health-digest',
            unsubscribeUrl,
            data: {
              firstName: member.name?.split(' ')[0] || 'there',
              date: new Date().toLocaleDateString('en-US', { dateStyle: 'long' }),
              healthScore: score,
              mergedCount: resolvedCount,
              issueCount: activeFindings.length,
              issues: displayIssues.map(mapIssue),
              issueGroups,
              overflowText,
              dashboardLink,
              showDashboardLink: isApproximate,
              repos: [{ name: repo, healthPercent: score, prCount: allPrNumbers.size }],
              appUrl: appConfig.frontendUrl,
              unsubscribeUrl,
              frequencyOptions: memberFreqOptions,
              orgName: org.name,
              roleName: member.role,
              accuracyNote,
            },
          });
        }),
      );

      for (let j = 0; j < results.length; j++) {
        const result = results[j];
        if (result.status === 'fulfilled') {
          successfulMembers.push(batch[j].userId);
        } else {
          failedMembers.push({ userId: batch[j].userId, email: batch[j].email ?? '', role: batch[j].role });
        }
      }

      const failures = results.filter((r) => r.status === 'rejected');
      if (failures.length > 0) {
        logger.error({ orgId, failureCount: failures.length, batchIndex: i }, 'Some digest emails failed in batch');
      }
    }

    if (successfulMembers.length > 0) {
      await db
        .update(findings)
        .set({ lastAlertedAt: new Date() })
        .where(
          and(
            eq(findings.orgId, orgId),
            eq(findings.repo, repo),
            eq(findings.status, 'active'),
          ),
        );
    }

    if (failedMembers.length > 0) {
      await this.failedOpsService.record({
        orgId,
        category: FAILED_OP_CATEGORIES.EMAIL_NOTIFICATION,
        operation: FAILED_OP_OPERATIONS.SEND_DIGEST_EMAIL,
        severity: 'warning',
        title: `Digest delivery failed for ${failedMembers.length} member(s)`,
        detail: `Failed to deliver PR health digest to ${failedMembers.length} of ${eligibleMembers.length} members.`,
        context: { repo, failedMemberIds: failedMembers.map(m => m.userId) },
        retryable: 'yes',
      });

      await this.notificationsService.notify({
        orgId,
        category: 'pr_health',
        title: 'Your PR health digest could not be delivered',
        body: `Your email digest for ${repo} could not be delivered. View your findings in the dashboard.`,
        actionUrl: '/pr-health',
        resourceType: 'pr_health_digest',
        resourceId: `digest-fail-${orgId}-${Date.now()}`,
        severity: 'warning',
        recipients: failedMembers.map(m => ({ userId: m.userId, email: m.email, role: m.role })),
      });
    }

    const deliveryStatus = failedMembers.length === 0
      ? 'sent'
      : successfulMembers.length > 0
        ? 'partial'
        : 'failed';

    try {
      await db.insert(notificationDeliveryLog).values({
        orgId,
        triggerType: 'pr_health_digest',
        category: 'pr_health',
        title: subject,
        resourceType: 'pr_health_digest',
        resourceId: `digest-${orgId}-${Date.now()}`,
        status: deliveryStatus,
        errorMessage: failedMembers.length > 0
          ? `${failedMembers.length} of ${eligibleMembers.length} emails failed`
          : null,
        recipientCount: successfulMembers.length,
      });
    } catch (err) {
      logger.error({ orgId, err: String(err) }, 'Failed to write delivery log');
    }
  }

  async sendDigestsForOrgs(orgEntries: [string, string][]) {
    const startTime = Date.now();
    const processed: string[] = [];
    const failed: string[] = [];

    for (const [orgId] of orgEntries) {
      await this.redis?.set(`digest:processing:${orgId}`, Date.now().toString(), 'PX', TIMEOUTS.DIGEST_PROCESSING_TTL_MS);
    }

    for (const [orgId, repo] of orgEntries) {
      if (Date.now() - startTime > WALL_CLOCK_MAX_MS) {
        const remaining = orgEntries.length - processed.length - failed.length;
        const skippedOrgs = orgEntries.slice(processed.length + failed.length);
        logger.warn(
          { processed: processed.length, failed: failed.length, remaining, elapsed: Date.now() - startTime },
          'PR Health digest retry also hit wall-clock timeout — remaining orgs will wait for next daily run',
        );

        for (const [skippedOrgId] of skippedOrgs) {
          await this.notifyDigestSkipped(skippedOrgId);
          await this.redis?.del(`digest:processing:${skippedOrgId}`);
        }
        break;
      }

      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        await Promise.race([
          this.sendDigestForOrg(orgId, repo),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('Digest timeout')), ORG_DIGEST_TIMEOUT_MS);
          }),
        ]);
        processed.push(orgId);
        await this.redis?.del(`digest:processing:${orgId}`);
      } catch (err) {
        const isTimeout = err instanceof Error && err.message === 'Digest timeout';
        logger.error({ orgId, err: String(err), isTimeout }, 'PR Health digest retry failed for org');
        failed.push(orgId);
        await this.redis?.del(`digest:processing:${orgId}`);
        if (isTimeout) {
          await this.recordDigestTimeout(orgId);
        }
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    logger.info(
      { processed: processed.length, failed: failed.length, durationMs: Date.now() - startTime },
      'PR Health digest retry run completed',
    );

    return { processed: processed.length, failed: failed.length };
  }

  private async requeueSkippedOrgs(skipped: [string, string][]): Promise<void> {
    if (skipped.length === 0) return;

    try {
      await this.digestQueue.add(
        'digest-retry',
        { orgEntries: skipped, isRetry: true },
        {
          delay: 2 * 60 * 1000,
          removeOnComplete: { count: 3 },
          removeOnFail: { count: 7 },
          attempts: 1,
        },
      );
      logger.info(
        { skippedCount: skipped.length, delayMs: 120_000 },
        'Requeued skipped orgs for retry',
      );
    } catch (err) {
      logger.error({ err: String(err), skippedCount: skipped.length }, 'Failed to requeue skipped orgs');

      const skippedOrgIds = skipped.map(([id]) => id);
      await this.failedOpsService.record({
        orgId: skippedOrgIds[0],
        category: FAILED_OP_CATEGORIES.EMAIL_NOTIFICATION,
        operation: FAILED_OP_OPERATIONS.SEND_DIGEST_EMAIL,
        severity: 'critical',
        title: `PR Health digest skipped for ${skipped.length} org(s) — retry failed`,
        detail: `Wall-clock timeout skipped ${skipped.length} orgs and the retry job could not be scheduled. These orgs will not receive digests until the next daily run.`,
        context: { skippedOrgIds },
        retryable: 'yes',
      }).catch(e => logger.error({ err: String(e) }, 'Failed to record requeue failure'));

      for (const [orgId] of skipped) {
        await this.notifyDigestSkipped(orgId);
      }
    }
  }

  private async recordDigestTimeout(orgId: string): Promise<void> {
    try {
      await this.failedOpsService.record({
        orgId,
        category: FAILED_OP_CATEGORIES.EMAIL_NOTIFICATION,
        operation: FAILED_OP_OPERATIONS.SEND_DIGEST_EMAIL,
        severity: 'warning',
        title: 'PR Health digest timed out',
        detail: 'Digest processing exceeded 60 seconds for this organization. Will retry next scheduled run.',
        retryable: 'yes',
      });

      await this.notifyDigestSkipped(orgId);
    } catch (notifyErr) {
      logger.error({ orgId, err: String(notifyErr) }, 'Failed to record digest timeout');
    }
  }

  private async notifyDigestSkipped(orgId: string): Promise<void> {
    try {
      const db = getDb();
      const members = await db
        .select({ userId: orgMembers.userId })
        .from(orgMembers)
        .where(and(eq(orgMembers.orgId, orgId), inArray(orgMembers.role, ['admin', 'owner'])))
        .limit(50);

      if (members.length === 0) return;

      const today = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      await db.insert(notifications).values(
        members.map((m) => ({
          userId: m.userId,
          orgId,
          category: 'pr_health' as const,
          title: 'PR Health digest delayed',
          body: `Your PR Health digest for ${today} could not be delivered due to a processing delay. It will retry on the next scheduled run. View current findings in the PR Health dashboard.`,
          actionUrl: '/pr-health',
          resourceType: 'pr_health_digest' as const,
          resourceId: orgId,
          severity: 'info' as const,
        })),
      );
    } catch (err) {
      logger.error({ orgId, err: String(err) }, 'Failed to notify admins about skipped digest');
    }
  }
}
