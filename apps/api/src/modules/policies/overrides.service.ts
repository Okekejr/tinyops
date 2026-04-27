import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { getDb, policyOverrides, policyEvaluations } from '@tinyops/db';
import { eq, and, desc } from 'drizzle-orm';
import { IntegrationsService } from '../integrations/integrations.service';

const OVERRIDE_DURATION_HOURS = 4;

@Injectable()
export class OverridesService {
  constructor(private readonly integrationsService: IntegrationsService) {}

  async requestOverride(input: {
    orgId: string;
    policyId: string;
    evaluationId: string;
    repo: string;
    prNumber: number;
    sha: string;
    requestedBy: string;
    requestReason: string;
  }) {
    const db = getDb();
    const expiresAt = new Date(Date.now() + OVERRIDE_DURATION_HOURS * 60 * 60 * 1000);

    const [override] = await db
      .insert(policyOverrides)
      .values({
        orgId: input.orgId,
        policyId: input.policyId,
        evaluationId: input.evaluationId,
        repo: input.repo,
        prNumber: input.prNumber,
        sha: input.sha,
        requestedBy: input.requestedBy,
        requestReason: input.requestReason,
        status: 'pending',
        expiresAt,
      })
      .returning();

    return override;
  }

  async approve(overrideId: string, approvedBy: string, reason?: string) {
    const db = getDb();
    const [existing] = await db
      .select()
      .from(policyOverrides)
      .where(eq(policyOverrides.id, overrideId))
      .limit(1);

    if (!existing) throw new NotFoundException('Override not found');
    if (existing.status !== 'pending') throw new ForbiddenException('Override is not pending');
    if (existing.requestedBy === approvedBy) throw new ForbiddenException('Cannot approve your own override request');

    const [updated] = await db
      .update(policyOverrides)
      .set({
        status: 'approved',
        approvedBy,
        approvalReason: reason,
        resolvedAt: new Date(),
        expiresAt: new Date(Date.now() + OVERRIDE_DURATION_HOURS * 60 * 60 * 1000),
      })
      .where(eq(policyOverrides.id, overrideId))
      .returning();

    await db
      .update(policyEvaluations)
      .set({
        overrideBy: approvedBy,
        overrideReason: reason ?? 'Override approved',
      })
      .where(eq(policyEvaluations.id, existing.evaluationId));

    try {
      await this.integrationsService.executeAction(existing.orgId, 'github', 'set_commit_status', {
        sha: existing.sha,
        state: 'success',
        context: `TinyOps/override`,
        description: `Override approved — expires in ${OVERRIDE_DURATION_HOURS}h`,
      }, { repo: existing.repo });
    } catch {
      // best-effort
    }

    return updated;
  }

  async deny(overrideId: string, approvedBy: string, reason?: string) {
    const db = getDb();
    const [existing] = await db
      .select()
      .from(policyOverrides)
      .where(eq(policyOverrides.id, overrideId))
      .limit(1);

    if (!existing) throw new NotFoundException('Override not found');
    if (existing.status !== 'pending') throw new ForbiddenException('Override is not pending');

    const [updated] = await db
      .update(policyOverrides)
      .set({
        status: 'denied',
        approvedBy,
        approvalReason: reason,
        resolvedAt: new Date(),
      })
      .where(eq(policyOverrides.id, overrideId))
      .returning();

    return updated;
  }

  async listByPolicy(policyId: string) {
    const db = getDb();
    return db
      .select()
      .from(policyOverrides)
      .where(eq(policyOverrides.policyId, policyId))
      .orderBy(desc(policyOverrides.createdAt))
      .limit(50);
  }

  async findById(id: string) {
    const db = getDb();
    const [override] = await db
      .select()
      .from(policyOverrides)
      .where(eq(policyOverrides.id, id))
      .limit(1);
    if (!override) throw new NotFoundException('Override not found');
    return override;
  }
}
