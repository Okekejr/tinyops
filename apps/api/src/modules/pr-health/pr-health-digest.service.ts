import { Injectable } from '@nestjs/common';
import { getDb, rules, findings, organizations, users, orgMembers } from '@tinyops/db';
import { eq, and, gt } from 'drizzle-orm';
import { PR_HEALTH_PACK_ID, SCORE_WEIGHTS } from '@tinyops/shared';
import { EmailProvider } from '../integrations/providers/email.provider';
import type { Finding } from './pr-health.service';

@Injectable()
export class PrHealthDigestService {
  private emailProvider = new EmailProvider();

  async sendDigestsForAllOrgs() {
    const db = getDb();

    const allPackRules = await db
      .select({ orgId: rules.orgId, conditionConfig: rules.conditionConfig })
      .from(rules)
      .where(eq(rules.packId, PR_HEALTH_PACK_ID));

    // Deduplicate: one digest per org, pick the first repo found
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
      } catch {
        // Skip orgs that fail — don't block the batch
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
    const totalWeight = stale * 3 + oversized * 2 + missingTests * 2;
    const allPrNumbers = new Set([...activeFindings, ...resolvedRecently].map((f) => f.prNumber));
    const totalPrs = allPrNumbers.size || 1;
    const maxWeight = totalPrs * 7;
    const score = Math.round(Math.max(0, 100 - (totalWeight / maxWeight) * 100));

    const [org] = await db
      .select({ id: organizations.id, ownerId: organizations.ownerId })
      .from(organizations)
      .where(eq(organizations.id, orgId));
    if (!org) return;

    const [owner] = await db
      .select({ email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, org.ownerId));
    if (!owner?.email) return;

    const dashboardUrl = `${process.env.FRONTEND_URL ?? 'https://app.tinyops.dev'}/dashboard/pr-health`;

    const issuesList = activeFindings
      .slice(0, 10)
      .map((f) => `• PR #${f.prNumber} "${f.prTitle}" — ${f.detail}`)
      .join('\n');

    const resolvedCount = resolvedRecently.length;
    const subject = activeFindings.length > 0
      ? `PR Health Report — ${activeFindings.length} issue${activeFindings.length !== 1 ? 's' : ''} in ${repo}`
      : `PR Health Report — ${repo} is healthy`;

    const body = [
      `Your Daily PR Health Report`,
      `Repository: ${repo}`,
      `Health Score: ${score}/100`,
      '',
      activeFindings.length > 0 ? `${activeFindings.length} issues need attention:` : 'No issues — your repo is healthy!',
      issuesList,
      '',
      resolvedCount > 0 ? `${resolvedCount} issues resolved since TinyOps flagged them.` : '',
      '',
      `View Dashboard: ${dashboardUrl}`,
      '',
      '---',
      'Manage notification preferences: ' + dashboardUrl + '/settings',
      'Sent by TinyOps PR Health',
    ].filter(Boolean).join('\n');

    await this.emailProvider.executeAction(
      {},
      'send',
      { to: owner.email, subject, body },
    );
  }
}
