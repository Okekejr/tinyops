import { Injectable, Inject, Logger } from '@nestjs/common';
import { eq, and, inArray, lt, sql, desc, count } from 'drizzle-orm';
import { getDb, suggestions, organizations, rules } from '@tinyops/db';
import { PLAN_LIMITS } from '@tinyops/shared';
import { SUGGESTION_LIMITS } from '@tinyops/shared';
import type {
  AISuggestion,
  SuggestionListResponse,
  SuggestionSource,
  SuggestionTrigger,
  SuggestionCategory,
  SuggestionStatus,
  SuggestionEvidence,
  SuggestedRuleConfig,
  SuggestionAcceptResponse,
} from '@tinyops/shared';
import { AIBudgetService } from './ai/ai-budget.service';

interface ListFilters {
  page?: number;
  pageSize?: number;
  source?: SuggestionSource;
  category?: SuggestionCategory;
  sort?: 'priority' | 'confidence' | 'newest';
}

interface UpsertSuggestion {
  source: SuggestionSource;
  trigger: SuggestionTrigger;
  category: SuggestionCategory;
  title: string;
  description?: string | null;
  reason: string;
  confidence: number;
  confidenceReason?: string | null;
  dataPoints?: Record<string, unknown> | null;
  evidence?: SuggestionEvidence | null;
  suggestedRule?: SuggestedRuleConfig | null;
  deduplicationKey: string;
}

@Injectable()
export class SuggestionsService {
  private readonly logger = new Logger(SuggestionsService.name);

  constructor(private readonly budgetService: AIBudgetService) {}

  async listActive(orgId: string, filters: ListFilters = {}): Promise<SuggestionListResponse> {
    const db = getDb();
    const page = filters.page ?? 1;
    const pageSize = Math.min(filters.pageSize ?? 20, 50);
    const offset = (page - 1) * pageSize;

    const conditions = [eq(suggestions.orgId, orgId), eq(suggestions.status, 'active')];

    if (filters.source) {
      conditions.push(eq(suggestions.source, filters.source));
    }
    if (filters.category) {
      conditions.push(eq(suggestions.category, filters.category));
    }

    const orderBy = this.getOrderBy(filters.sort ?? 'priority');

    const [rows, totalResult] = await Promise.all([
      db
        .select()
        .from(suggestions)
        .where(and(...conditions))
        .orderBy(...orderBy)
        .limit(pageSize)
        .offset(offset),
      db
        .select({ count: count() })
        .from(suggestions)
        .where(and(...conditions)),
    ]);

    const total = totalResult[0]?.count ?? 0;

    return {
      data: rows.map(this.toApiSuggestion),
      page,
      pageSize,
      total,
      hasMore: offset + rows.length < total,
      activeCount: total,
    };
  }

  async getById(orgId: string, id: string): Promise<AISuggestion | null> {
    const db = getDb();
    const [row] = await db
      .select()
      .from(suggestions)
      .where(and(eq(suggestions.orgId, orgId), eq(suggestions.id, id)))
      .limit(1);

    return row ? this.toApiSuggestion(row) : null;
  }

  async dismiss(orgId: string, id: string, userId: string, reason?: string): Promise<void> {
    const db = getDb();
    await db
      .update(suggestions)
      .set({
        status: 'dismissed',
        dismissedAt: new Date(),
        dismissedBy: userId,
        dismissReason: reason ?? null,
        updatedAt: new Date(),
      })
      .where(and(eq(suggestions.orgId, orgId), eq(suggestions.id, id), eq(suggestions.status, 'active')));
  }

  async snooze(orgId: string, id: string, days: 7 | 14 | 30): Promise<void> {
    const db = getDb();
    const snoozedUntil = new Date();
    snoozedUntil.setDate(snoozedUntil.getDate() + days);

    await db
      .update(suggestions)
      .set({
        status: 'snoozed',
        snoozedUntil,
        updatedAt: new Date(),
      })
      .where(and(eq(suggestions.orgId, orgId), eq(suggestions.id, id), eq(suggestions.status, 'active')));
  }

  async accept(
    orgId: string,
    id: string,
    userId: string,
    overrides?: { name?: string },
  ): Promise<SuggestionAcceptResponse | { error: string; code: number }> {
    const db = getDb();

    const [org] = await db
      .select({ plan: organizations.plan })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    const plan = (org?.plan ?? 'free') as keyof typeof PLAN_LIMITS;
    const planLimits = PLAN_LIMITS[plan];
    if (!planLimits) {
      return { error: 'Invalid plan', code: 400 };
    }

    return await db.transaction(async (tx) => {
      // Lock the suggestion row to serialize concurrent accepts
      await tx.execute(
        sql`SELECT id FROM suggestions WHERE org_id = ${orgId} AND id = ${id} LIMIT 1 FOR UPDATE`,
      );

      // Re-read with Drizzle to get camelCase mapped fields
      const [suggestion] = await tx
        .select()
        .from(suggestions)
        .where(and(eq(suggestions.orgId, orgId), eq(suggestions.id, id)))
        .limit(1);

      if (!suggestion) {
        return { error: 'Suggestion not found', code: 404 };
      }

      if (suggestion.status === 'accepted' && suggestion.acceptedRuleId) {
        const [existingRule] = await tx
          .select({ name: rules.name })
          .from(rules)
          .where(eq(rules.id, suggestion.acceptedRuleId))
          .limit(1);
        return {
          ruleId: suggestion.acceptedRuleId,
          ruleName: existingRule?.name ?? 'Rule',
          alreadyAccepted: true,
        } as SuggestionAcceptResponse;
      }

      if (suggestion.status !== 'active') {
        return { error: 'Suggestion is not active', code: 400 };
      }

      if (!suggestion.suggestedRule) {
        return { error: 'No rule configuration available', code: 400 };
      }

      if (planLimits.maxRules !== -1) {
        const ruleResult = await tx.execute(
          sql`SELECT id FROM rules WHERE org_id = ${orgId} AND enabled = true LIMIT ${planLimits.maxRules + 1} FOR UPDATE`,
        );
        const ruleCount = (ruleResult as unknown as { rows: Array<{ id: string }> }).rows.length;

        if (ruleCount >= planLimits.maxRules) {
          return { error: 'Rule quota exceeded. Upgrade your plan to create more rules.', code: 402 };
        }
      }

      const ruleConfig = suggestion.suggestedRule as SuggestedRuleConfig;
      const ruleName = overrides?.name || ruleConfig.name;

      const sourceTemplateId = suggestion.deduplicationKey.startsWith('collaborative:')
        ? suggestion.deduplicationKey.slice('collaborative:'.length)
        : null;

      const [createdRule] = await tx
        .insert(rules)
        .values({
          orgId,
          name: ruleName,
          description: `Created from suggestion: ${suggestion.title}`,
          yamlSource: JSON.stringify(ruleConfig),
          parsedRule: ruleConfig as unknown as Record<string, unknown>,
          enabled: true,
          mode: 'shadow',
          triggerType: ruleConfig.triggerType,
          triggerConfig: ruleConfig.triggerConfig,
          conditionConfig: ruleConfig.conditionConfig,
          actionConfig: ruleConfig.actionConfig,
          createdBy: userId,
          sourceTemplateId,
        })
        .returning({ id: rules.id });

      await tx
        .update(suggestions)
        .set({
          status: 'accepted',
          acceptedBy: userId,
          acceptedAt: new Date(),
          acceptedRuleId: createdRule.id,
          updatedAt: new Date(),
        })
        .where(eq(suggestions.id, id));

      return { ruleId: createdRule.id, ruleName };
    });
  }

  async getBudget(orgId: string): Promise<{ used: number; limit: number; remaining: number; resetAt: string } | null> {
    const db = getDb();
    const [org] = await db
      .select({ plan: organizations.plan })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    const plan = (org?.plan ?? 'free') as string;
    if (plan === 'free') return null;

    const budgetInfo = await this.budgetService.getRemaining(orgId, plan);
    const cap = ({ pro: 100, team: 500, business: 2000 } as Record<string, number>)[plan] ?? 0;

    return {
      used: cap - budgetInfo.remaining,
      limit: cap,
      remaining: budgetInfo.remaining,
      resetAt: budgetInfo.resetAt,
    };
  }

  async restore(orgId: string, id: string): Promise<void> {
    const db = getDb();
    await db
      .update(suggestions)
      .set({
        status: 'active',
        dismissedAt: null,
        dismissedBy: null,
        dismissReason: null,
        updatedAt: new Date(),
      })
      .where(and(eq(suggestions.orgId, orgId), eq(suggestions.id, id), eq(suggestions.status, 'dismissed')));
  }

  async listDismissed(orgId: string, page = 1, pageSize = 20): Promise<SuggestionListResponse> {
    const db = getDb();
    pageSize = Math.min(pageSize, 50);
    const offset = (page - 1) * pageSize;

    const [rows, totalResult] = await Promise.all([
      db
        .select()
        .from(suggestions)
        .where(and(eq(suggestions.orgId, orgId), eq(suggestions.status, 'dismissed')))
        .orderBy(desc(suggestions.dismissedAt))
        .limit(pageSize)
        .offset(offset),
      db
        .select({ count: count() })
        .from(suggestions)
        .where(and(eq(suggestions.orgId, orgId), eq(suggestions.status, 'dismissed'))),
    ]);

    const total = totalResult[0]?.count ?? 0;

    return {
      data: rows.map(this.toApiSuggestion),
      page,
      pageSize,
      total,
      hasMore: offset + rows.length < total,
      activeCount: 0,
    };
  }

  async upsertFromScan(orgId: string, items: UpsertSuggestion[]): Promise<AISuggestion[]> {
    const db = getDb();
    const capped = items.slice(0, SUGGESTION_LIMITS.MAX_NEW_PER_SCAN);
    const results: AISuggestion[] = [];

    for (const item of capped) {
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + SUGGESTION_LIMITS.EXPIRY_DAYS);

      const [row] = await db
        .insert(suggestions)
        .values({
          orgId,
          source: item.source,
          trigger: item.trigger,
          category: item.category,
          title: item.title,
          description: item.description ?? null,
          reason: item.reason,
          confidence: item.confidence,
          confidenceReason: item.confidenceReason ?? null,
          dataPoints: item.dataPoints ?? null,
          evidence: item.evidence ?? null,
          suggestedRule: item.suggestedRule ?? null,
          deduplicationKey: item.deduplicationKey,
          expiresAt,
        })
        .onConflictDoUpdate({
          target: [suggestions.orgId, suggestions.deduplicationKey],
          set: {
            title: item.title,
            description: item.description ?? null,
            reason: item.reason,
            confidence: item.confidence,
            confidenceReason: item.confidenceReason ?? null,
            dataPoints: item.dataPoints ?? null,
            evidence: item.evidence ?? null,
            suggestedRule: item.suggestedRule ?? null,
            updatedAt: new Date(),
          },
          where: inArray(suggestions.status, ['active', 'snoozed']),
        })
        .returning();

      if (row) {
        results.push(this.toApiSuggestion(row));
      }
    }

    return results;
  }

  async expireStale(): Promise<number> {
    const db = getDb();
    const result = await db
      .update(suggestions)
      .set({ status: 'expired', updatedAt: new Date() })
      .where(
        and(
          inArray(suggestions.status, ['active', 'snoozed']),
          lt(suggestions.expiresAt, new Date()),
        ),
      )
      .returning({ id: suggestions.id });

    return result.length;
  }

  async unsnoozeDue(): Promise<number> {
    const db = getDb();
    const result = await db
      .update(suggestions)
      .set({ status: 'active', snoozedUntil: null, updatedAt: new Date() })
      .where(
        and(
          eq(suggestions.status, 'snoozed'),
          lt(suggestions.snoozedUntil, new Date()),
        ),
      )
      .returning({ id: suggestions.id });

    return result.length;
  }

  async getActiveCount(orgId: string): Promise<number> {
    const db = getDb();
    const [result] = await db
      .select({ count: count() })
      .from(suggestions)
      .where(and(eq(suggestions.orgId, orgId), eq(suggestions.status, 'active')));

    return result?.count ?? 0;
  }

  async markStaleByProvider(orgId: string, provider: string): Promise<void> {
    const db = getDb();
    await db
      .update(suggestions)
      .set({ status: 'expired', updatedAt: new Date() })
      .where(
        and(
          eq(suggestions.orgId, orgId),
          eq(suggestions.source, provider),
          eq(suggestions.status, 'active'),
        ),
      );
  }

  private getOrderBy(sort: 'priority' | 'confidence' | 'newest') {
    switch (sort) {
      case 'confidence':
        return [desc(suggestions.confidence)];
      case 'newest':
        return [desc(suggestions.createdAt)];
      case 'priority':
      default:
        return [
          desc(sql`CASE ${suggestions.category} WHEN 'problem' THEN 3 WHEN 'optimization' THEN 2 WHEN 'cleanup' THEN 1 ELSE 0 END * ${suggestions.confidence}`),
        ];
    }
  }

  private toApiSuggestion(row: typeof suggestions.$inferSelect): AISuggestion {
    return {
      id: row.id,
      orgId: row.orgId,
      source: row.source as SuggestionSource,
      trigger: row.trigger as SuggestionTrigger,
      category: row.category as SuggestionCategory,
      title: row.title,
      description: row.description,
      reason: row.reason,
      confidence: row.confidence,
      confidenceReason: row.confidenceReason,
      dataPoints: row.dataPoints,
      evidence: row.evidence as SuggestionEvidence | null,
      suggestedRule: row.suggestedRule as SuggestedRuleConfig | null,
      status: row.status as SuggestionStatus,
      dismissedAt: row.dismissedAt?.toISOString() ?? null,
      dismissedBy: row.dismissedBy,
      dismissReason: row.dismissReason,
      snoozedUntil: row.snoozedUntil?.toISOString() ?? null,
      acceptedRuleId: row.acceptedRuleId,
      acceptedBy: row.acceptedBy,
      acceptedAt: row.acceptedAt?.toISOString() ?? null,
      expiresAt: row.expiresAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
