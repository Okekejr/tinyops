import { Injectable } from '@nestjs/common';
import { getDb, integrations, rules, executions, organizations, orgMembers, lifecycleEmails } from '@tinyops/db';
import { eq, and, count, gte, sql } from 'drizzle-orm';

export interface LifecycleState {
  hasIntegration: boolean;
  integrationCount: number;
  hasActiveRules: boolean;
  activeRuleCount: number;
  hasExecutions: boolean;
  executionCount: number;
  issuesFoundCount: number;
  topIssues: Array<{ title: string; repoName: string; daysOld?: number }>;
  plan: string;
  isOwner: boolean;
  memberCount: number;
  daysSinceSignup: number;
  hasUpgraded: boolean;
  usagePercent: number;
  sequenceEmailsSent: number;
  lastEmailOpenedAt: Date | null;
  lastEmailClickedAt: Date | null;
}

@Injectable()
export class LifecycleStateService {
  async getUserState(userId: string, orgId: string): Promise<LifecycleState> {
    const db = getDb();

    const [
      integrationRows,
      ruleRows,
      executionStats,
      orgRow,
      memberRows,
      lifecycleRows,
      topFindings,
    ] = await Promise.all([
      db.select({ id: integrations.id })
        .from(integrations)
        .where(eq(integrations.orgId, orgId))
        .limit(10),
      db.select({ id: rules.id })
        .from(rules)
        .where(and(eq(rules.orgId, orgId), eq(rules.enabled, true)))
        .limit(100),
      db.select({
        total: count(),
        withFindings: sql<number>`count(*) filter (where ${executions.conditionResult} = true)`,
      })
        .from(executions)
        .where(and(
          eq(executions.orgId, orgId),
          gte(executions.startedAt, sql`now() - interval '14 days'`),
        ))
        .limit(1),
      db.select({
        plan: organizations.plan,
        ownerId: organizations.ownerId,
        createdAt: organizations.createdAt,
      })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1),
      db.select({ id: orgMembers.id })
        .from(orgMembers)
        .where(eq(orgMembers.orgId, orgId))
        .limit(100),
      db.select({
        sentCount: sql<number>`count(*) filter (where ${lifecycleEmails.status} = 'sent')`,
        lastOpened: sql<Date | null>`max(${lifecycleEmails.openedAt})`,
        lastClicked: sql<Date | null>`max(${lifecycleEmails.clickedAt})`,
      })
        .from(lifecycleEmails)
        .where(and(eq(lifecycleEmails.userId, userId), eq(lifecycleEmails.orgId, orgId)))
        .limit(1),
      db.select({
        triggerData: executions.triggerData,
        startedAt: executions.startedAt,
      })
        .from(executions)
        .where(and(
          eq(executions.orgId, orgId),
          eq(executions.conditionResult, true),
          gte(executions.startedAt, sql`now() - interval '7 days'`),
        ))
        .orderBy(sql`${executions.startedAt} desc`)
        .limit(3),
    ]);

    const org = orgRow[0];
    const stats = executionStats[0];
    const lifecycle = lifecycleRows[0];
    const daysSinceSignup = org
      ? Math.floor((Date.now() - new Date(org.createdAt!).getTime()) / 86_400_000)
      : 0;

    const topIssues = topFindings.map((f) => {
      const data = f.triggerData as Record<string, unknown> | null;
      return {
        title: (data?.title as string) ?? 'Issue detected',
        repoName: (data?.repoName as string) ?? 'repository',
        daysOld: f.startedAt ? Math.floor((Date.now() - new Date(f.startedAt).getTime()) / 86_400_000) : undefined,
      };
    });

    return {
      hasIntegration: integrationRows.length > 0,
      integrationCount: integrationRows.length,
      hasActiveRules: ruleRows.length > 0,
      activeRuleCount: ruleRows.length,
      hasExecutions: (stats?.total ?? 0) > 0,
      executionCount: stats?.total ?? 0,
      issuesFoundCount: stats?.withFindings ?? 0,
      topIssues,
      plan: org?.plan ?? 'free',
      isOwner: org?.ownerId === userId,
      memberCount: memberRows.length,
      daysSinceSignup,
      hasUpgraded: org?.plan !== 'free',
      usagePercent: this.computeUsagePercent(stats?.total ?? 0, org?.plan ?? 'free'),
      sequenceEmailsSent: lifecycle?.sentCount ?? 0,
      lastEmailOpenedAt: lifecycle?.lastOpened ?? null,
      lastEmailClickedAt: lifecycle?.lastClicked ?? null,
    };
  }

  private computeUsagePercent(executionCount: number, plan: string): number {
    const dailyLimits: Record<string, number> = { free: 100, pro: 1000, team: 5000, business: 10000 };
    const limit = dailyLimits[plan] ?? 100;
    return Math.min(100, Math.round((executionCount / (limit * 14)) * 100));
  }

  shouldSkipFromState(state: LifecycleState): { skip: boolean; reason?: string } {
    if (state.hasUpgraded) return { skip: true, reason: 'already_upgraded' };
    if (!state.isOwner) return { skip: true, reason: 'not_org_owner' };
    return { skip: false };
  }
}
