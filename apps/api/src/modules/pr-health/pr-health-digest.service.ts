import { Injectable } from '@nestjs/common';
import { getDb, rules, findings, organizations, users, orgMembers, notificationPreferences } from '@tinyops/db';
import { eq, and, gt } from 'drizzle-orm';
import { PR_HEALTH_PACK_ID, SCORE_WEIGHTS } from '@tinyops/shared';
import { sendTemplateEmail } from '@tinyops/email';
import { appConfig } from '../../common/app-config';
import { NotificationsService } from '../notifications/notifications.service';
import { logger } from '../../common/logger';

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

@Injectable()
export class PrHealthDigestService {
  constructor(private readonly notificationsService: NotificationsService) {}

  async sendDigestsForAllOrgs() {
    const db = getDb();

    const allPackRules = await db
      .select({ orgId: rules.orgId, conditionConfig: rules.conditionConfig })
      .from(rules)
      .where(eq(rules.packId, PR_HEALTH_PACK_ID));

    const orgRepoMap = new Map<string, string>();
    for (const r of allPackRules) {
      if (orgRepoMap.has(r.orgId)) continue;
      const repo = (r.conditionConfig as Record<string, unknown>)?.repo as string | undefined;
      if (repo) orgRepoMap.set(r.orgId, repo);
    }

    const processed: string[] = [];

    for (const [orgId, repo] of orgRepoMap) {
      try {
        await this.sendDigestForOrg(orgId, repo);
        processed.push(orgId);
      } catch (err) {
        logger.warn({ orgId, err: String(err) }, 'PR Health digest failed for org, skipping');
      }
    }

    return { processed: processed.length };
  }

  async sendDigestForOrg(orgId: string, repo: string) {
    const db = getDb();

    const activeFindings = await db
      .select()
      .from(findings)
      .where(and(eq(findings.orgId, orgId), eq(findings.repo, repo), eq(findings.status, 'active')));

    const recentlyAlerted = activeFindings.length > 0 && activeFindings.every(
      (f) => f.lastAlertedAt && new Date(f.lastAlertedAt).getTime() > Date.now() - 20 * 60 * 60 * 1000,
    );
    if (recentlyAlerted) return;

    const oneDayAgo = new Date(Date.now() - 86400000);
    const resolvedRecently = await db
      .select()
      .from(findings)
      .where(and(
        eq(findings.orgId, orgId),
        eq(findings.repo, repo),
        eq(findings.status, 'resolved'),
        gt(findings.resolvedAt, oneDayAgo),
      ));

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
    const overflowCount = Math.max(0, activeFindings.length - 5);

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

    const members = await db
      .select({ userId: orgMembers.userId, email: users.email, name: users.name, role: orgMembers.role })
      .from(orgMembers)
      .innerJoin(users, eq(users.id, orgMembers.userId))
      .where(eq(orgMembers.orgId, orgId));

    if (members.length === 0) return;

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
    let sentCount = 0;

    for (const member of members) {
      try {
        const pref = prefsMap.get(member.userId);
        const emailEnabled = pref?.emailEnabled ?? true;
        const emailFrequency = pref?.emailFrequency ?? 'daily_digest';
        if (!emailEnabled || emailFrequency !== 'daily_digest' || !member.email) continue;

        let unsubscribeToken: string;
        try {
          unsubscribeToken = await this.notificationsService.getOrCreateUnsubscribeToken(
            member.userId,
            orgId,
          );
        } catch (err) {
          logger.warn({ userId: member.userId, orgId, err: String(err) }, 'Failed to generate unsubscribe token, skipping member');
          continue;
        }

        const unsubscribeUrl = `${appConfig.frontendUrl}/unsubscribe/${unsubscribeToken}`;
        const apiBaseUrl = appConfig.apiUrl;
        const memberFreqOptions = {
          current: emailFrequency as 'immediate' | 'daily_digest',
          immediateUrl: `${apiBaseUrl}/api/unsubscribe/${unsubscribeToken}/category/pr_health/frequency/immediate`,
          digestUrl: `${apiBaseUrl}/api/unsubscribe/${unsubscribeToken}/category/pr_health/frequency/daily_digest`,
          disableUrl: `${apiBaseUrl}/api/unsubscribe/${unsubscribeToken}/category/pr_health`,
        };

        await sendTemplateEmail({
          to: member.email,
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
            overflowCount,
            repos: [{ name: repo, healthPercent: score, prCount: allPrNumbers.size }],
            appUrl: appConfig.frontendUrl,
            unsubscribeUrl,
            frequencyOptions: memberFreqOptions,
            orgName: org.name,
            roleName: member.role,
          },
        });
        sentCount++;
      } catch (err) {
        logger.warn(
          { userId: member.userId, orgId, err: String(err) },
          'PR Health digest failed for member, skipping',
        );
      }
    }

    if (sentCount > 0) {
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
  }
}
