import { Injectable, HttpStatus } from '@nestjs/common';
import { getDb, policies, policyEvaluations, organizations } from '@tinyops/db';
import { eq, and, sql, desc } from 'drizzle-orm';
import { PLAN_LIMITS, type PlanType, type CreatePolicyInput, type UpdatePolicyInput } from '@tinyops/shared';
import { IntegrationsService } from '../integrations/integrations.service';
import { AppException } from '../../common/app-exception';

@Injectable()
export class PoliciesService {
  constructor(private readonly integrationsService: IntegrationsService) {}

  async create(orgId: string, input: CreatePolicyInput) {
    await this.enforcePolicyLimit(orgId);

    const db = getDb();

    // Deduplication: check for existing active policy with same template or name
    if (input.templateId) {
      const existing = await db.query.policies.findFirst({
        where: and(
          eq(policies.orgId, orgId),
          eq(policies.templateId, input.templateId),
          eq(policies.isActive, true),
        ),
      });
      if (existing) {
        throw new AppException({
          code: 'CONFLICT',
          message: `A policy using the "${input.templateId}" template already exists: "${existing.name}"`,
          status: HttpStatus.CONFLICT,
        });
      }
    } else if (input.name) {
      const existing = await db.query.policies.findFirst({
        where: and(
          eq(policies.orgId, orgId),
          eq(policies.name, input.name),
          eq(policies.isActive, true),
        ),
      });
      if (existing) {
        throw new AppException({
          code: 'CONFLICT',
          message: `A policy named "${input.name}" already exists`,
          status: HttpStatus.CONFLICT,
        });
      }
    }

    const slug = await this.generateSlug(orgId, input.name);

    const [policy] = await db
      .insert(policies)
      .values({
        orgId,
        name: input.name,
        slug,
        description: input.description,
        type: input.type,
        enforcementLevel: input.enforcementLevel ?? 'advisory',
        conditions: input.conditions as Record<string, unknown>,
        repos: (input.repos ?? []) as unknown as Record<string, unknown>,
        message: input.message,
        templateId: input.templateId,
        isActive: true,
        advisoryStartedAt: new Date(),
      })
      .returning();

    return policy;
  }

  async findAll(orgId: string) {
    const db = getDb();
    return db
      .select()
      .from(policies)
      .where(eq(policies.orgId, orgId))
      .orderBy(desc(policies.createdAt));
  }

  async findById(id: string, orgId: string) {
    const db = getDb();
    const conditions = and(eq(policies.id, id), eq(policies.orgId, orgId));

    const [policy] = await db
      .select()
      .from(policies)
      .where(conditions)
      .limit(1);

    if (!policy) throw new AppException({ code: 'NOT_FOUND', message: 'Policy not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const readyToPromote = this.checkReadyToPromote(policy);
    const promotionProgress = this.getPromotionProgress(policy);
    return { ...policy, readyToPromote, promotionProgress };
  }

  async findByOrgAndRepo(orgId: string, repo: string) {
    const db = getDb();
    const allPolicies = await db
      .select()
      .from(policies)
      .where(
        and(
          eq(policies.orgId, orgId),
          eq(policies.isActive, true),
        ),
      );

    return allPolicies.filter((p) => {
      const repos = p.repos as string[];
      return repos.length === 0 || repos.includes(repo);
    });
  }

  async update(id: string, orgId: string, input: UpdatePolicyInput) {
    const db = getDb();
    const existing = await this.findById(id, orgId);

    const resetAdvisory =
      input.enforcementLevel &&
      input.enforcementLevel !== existing.enforcementLevel;

    const [updated] = await db
      .update(policies)
      .set({
        ...input,
        conditions: input.conditions as Record<string, unknown> | undefined,
        repos: input.repos as unknown as Record<string, unknown> | undefined,
        ...(resetAdvisory
          ? {
              advisoryStartedAt: new Date(),
              evaluationCount: 0,
              passCount: 0,
              failCount: 0,
              errorCount: 0,
            }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(policies.id, id))
      .returning();

    return updated;
  }

  async delete(id: string) {
    const db = getDb();
    await db.delete(policies).where(eq(policies.id, id));
  }

  async activate(id: string) {
    const db = getDb();
    const [updated] = await db
      .update(policies)
      .set({ isActive: true, updatedAt: new Date() })
      .where(eq(policies.id, id))
      .returning();
    return updated;
  }

  async deactivate(id: string) {
    const db = getDb();
    const [updated] = await db
      .update(policies)
      .set({ isActive: false, updatedAt: new Date() })
      .where(eq(policies.id, id))
      .returning();
    return updated;
  }

  async promote(id: string, orgId: string) {
    const existing = await this.findById(id, orgId);
    const nextLevel =
      existing.enforcementLevel === 'advisory'
        ? 'warn'
        : existing.enforcementLevel === 'warn'
          ? 'block'
          : null;

    if (!nextLevel) {
      throw new AppException({ code: 'FORBIDDEN', message: 'Policy is already at the highest enforcement level', status: HttpStatus.FORBIDDEN, recoverable: false });
    }

    const db = getDb();
    const [updated] = await db
      .update(policies)
      .set({
        enforcementLevel: nextLevel,
        advisoryStartedAt: new Date(),
        evaluationCount: 0,
        passCount: 0,
        failCount: 0,
        errorCount: 0,
        updatedAt: new Date(),
      })
      .where(eq(policies.id, id))
      .returning();

    return updated;
  }

  async incrementErrorCount(id: string) {
    const db = getDb();
    await db
      .update(policies)
      .set({
        errorCount: sql`${policies.errorCount} + 1`,
      })
      .where(eq(policies.id, id));
  }

  async updateStats(id: string, passed: boolean) {
    const db = getDb();
    await db
      .update(policies)
      .set({
        evaluationCount: sql`${policies.evaluationCount} + 1`,
        ...(passed
          ? { passCount: sql`${policies.passCount} + 1` }
          : { failCount: sql`${policies.failCount} + 1` }),
        lastEvaluatedAt: new Date(),
      })
      .where(eq(policies.id, id));
  }

  async tripCircuitBreaker(id: string) {
    const db = getDb();
    await db
      .update(policies)
      .set({
        circuitBreakerTrippedAt: new Date(),
        circuitBreakerTripCount: sql`${policies.circuitBreakerTripCount} + 1`,
      })
      .where(eq(policies.id, id));
  }

  async resetCircuitBreaker(id: string) {
    const db = getDb();
    await db
      .update(policies)
      .set({
        circuitBreakerTrippedAt: null,
        circuitBreakerTripCount: 0,
        errorCount: 0,
      })
      .where(eq(policies.id, id));
  }

  async clearCircuitBreaker(id: string) {
    const db = getDb();
    await db
      .update(policies)
      .set({ circuitBreakerTrippedAt: null })
      .where(eq(policies.id, id));
  }

  async pauseAll(orgId: string) {
    const db = getDb();
    await db
      .update(policies)
      .set({ isActive: false, updatedAt: new Date() })
      .where(and(eq(policies.orgId, orgId), eq(policies.isActive, true)));
  }

  async resumeAll(orgId: string) {
    const db = getDb();
    await db
      .update(policies)
      .set({ isActive: true, updatedAt: new Date() })
      .where(and(eq(policies.orgId, orgId), eq(policies.isActive, false)));
  }

  async getEvaluations(policyId: string, orgId: string, page = 1, pageSize = 20) {
    const db = getDb();
    const offset = (page - 1) * pageSize;
    const rows = await db
      .select()
      .from(policyEvaluations)
      .where(and(
        eq(policyEvaluations.policyId, policyId),
        eq(policyEvaluations.orgId, orgId),
      ))
      .orderBy(desc(policyEvaluations.evaluatedAt))
      .limit(pageSize)
      .offset(offset);
    return rows;
  }

  async validateConditionProviders(orgId: string, conditions: { logic: string; conditions: Array<{ provider: string; check: string }> }) {
    const warnings: string[] = [];

    let integrations: Array<{ provider: string; status: string }>;
    try {
      integrations = await this.integrationsService.listByOrg(orgId) as Array<{ provider: string; status: string }>;
    } catch {
      return warnings;
    }

    const checkedProviders = new Set<string>();
    for (const condition of conditions.conditions) {
      if (checkedProviders.has(condition.provider)) continue;
      checkedProviders.add(condition.provider);

      const connected = integrations.some(
        (i) => i.provider === condition.provider && i.status === 'active',
      );
      if (!connected) {
        warnings.push(`Provider "${condition.provider}" is not connected. This policy will error on every evaluation until you connect it.`);
      }
    }

    return warnings;
  }

  private checkReadyToPromote(policy: typeof policies.$inferSelect): boolean {
    if (policy.enforcementLevel === 'block') return false;
    if (!policy.advisoryStartedAt) return false;

    const daysSinceAdvisory =
      (Date.now() - new Date(policy.advisoryStartedAt).getTime()) /
      (1000 * 60 * 60 * 24);
    const hasEnoughEvaluations = (policy.evaluationCount ?? 0) >= 10;

    return daysSinceAdvisory >= 7 && hasEnoughEvaluations;
  }

  private getPromotionProgress(policy: typeof policies.$inferSelect): {
    daysSinceAdvisory: number;
    daysRequired: number;
    evaluationCount: number;
    evaluationsRequired: number;
    readyToPromote: boolean;
  } | null {
    if (policy.enforcementLevel === 'block') return null;
    if (!policy.advisoryStartedAt) return null;

    const daysSinceAdvisory =
      (Date.now() - new Date(policy.advisoryStartedAt).getTime()) /
      (1000 * 60 * 60 * 24);
    const evaluationCount = policy.evaluationCount ?? 0;

    return {
      daysSinceAdvisory: Math.floor(daysSinceAdvisory * 10) / 10,
      daysRequired: 7,
      evaluationCount,
      evaluationsRequired: 10,
      readyToPromote: daysSinceAdvisory >= 7 && evaluationCount >= 10,
    };
  }

  private async generateSlug(orgId: string, name: string): Promise<string> {
    const base = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60);
    let slug = base;
    const MAX_RETRIES = 20;
    const db = getDb();
    for (let i = 0; i < MAX_RETRIES; i++) {
      const existing = await db
        .select({ id: policies.id })
        .from(policies)
        .where(and(eq(policies.orgId, orgId), eq(policies.slug, slug)))
        .limit(1);
      if (existing.length === 0) return slug;
      slug = `${base}-${i + 2}`;
    }
    return `${base}-${Date.now().toString(36)}`;
  }

  async duplicate(id: string, orgId: string, newName?: string) {
    const source = await this.findById(id, orgId);
    await this.enforcePolicyLimit(orgId);

    const name = (newName ?? `Copy of ${source.name}`).slice(0, 64);
    const slug = await this.generateSlug(orgId, name);
    const db = getDb();
    const [copy] = await db
      .insert(policies)
      .values({
        orgId,
        name,
        slug,
        description: source.description,
        type: source.type,
        enforcementLevel: 'advisory',
        conditions: source.conditions as Record<string, unknown>,
        repos: source.repos as unknown as Record<string, unknown>,
        message: source.message,
        isActive: false,
        advisoryStartedAt: new Date(),
      })
      .returning();
    return copy;
  }

  async bulkAction(
    orgId: string,
    policyIds: string[],
    action: 'activate' | 'deactivate' | 'delete',
  ): Promise<{ succeeded: number; failed: number; errors?: Array<{ policyId: string; error: string }> }> {
    let succeeded = 0;
    const errors: Array<{ policyId: string; error: string }> = [];

    for (const policyId of policyIds) {
      try {
        await this.findById(policyId, orgId);
        if (action === 'activate') await this.activate(policyId);
        else if (action === 'deactivate') await this.deactivate(policyId);
        else await this.delete(policyId);
        succeeded++;
      } catch (err) {
        errors.push({ policyId, error: err instanceof Error ? err.message : String(err) });
      }
    }

    return { succeeded, failed: errors.length, ...(errors.length > 0 ? { errors } : {}) };
  }

  private async enforcePolicyLimit(orgId: string) {
    const db = getDb();
    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    const plan = (org?.plan ?? 'free') as PlanType;
    const limit = PLAN_LIMITS[plan].maxPolicies;
    if (limit === -1) return;

    const existing = await db
      .select()
      .from(policies)
      .where(eq(policies.orgId, orgId));

    if (existing.length >= limit) {
      throw new AppException({
        code: 'PLAN_LIMIT_EXCEEDED',
        message: `You've reached the ${limit}-policy limit on the ${plan} plan. Upgrade to add more.`,
        status: HttpStatus.FORBIDDEN,
        details: { resource: 'policy' },
      });
    }
  }
}
