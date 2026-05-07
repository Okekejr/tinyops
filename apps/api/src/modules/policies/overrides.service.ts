import { Injectable, HttpStatus } from '@nestjs/common';
import { getDb, policyOverrides, policyEvaluations, policies } from '@tinyops/db';
import { eq, and, desc, lte } from 'drizzle-orm';
import { IntegrationsService } from '../integrations/integrations.service';
import { logger as rootLogger } from '../../common/logger';
import { AppException } from '../../common/app-exception';

const log = rootLogger.child({ service: 'OverridesService' });
const OVERRIDE_DURATION_HOURS = 24;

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
    requestedBy: string | null;
    requestReason: string;
  }) {
    const db = getDb();

    const [evaluation] = await db
      .select({ id: policyEvaluations.id })
      .from(policyEvaluations)
      .where(and(
        eq(policyEvaluations.id, input.evaluationId),
        eq(policyEvaluations.orgId, input.orgId),
      ))
      .limit(1);
    if (!evaluation) throw new AppException({ code: 'NOT_FOUND', message: 'Evaluation not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const [policy] = await db
      .select({ id: policies.id })
      .from(policies)
      .where(and(
        eq(policies.id, input.policyId),
        eq(policies.orgId, input.orgId),
      ))
      .limit(1);
    if (!policy) throw new AppException({ code: 'NOT_FOUND', message: 'Policy not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const expiresAt = new Date(Date.now() + OVERRIDE_DURATION_HOURS * 60 * 60 * 1000);

    try {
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
    } catch (err: unknown) {
      if ((err as { code?: string }).code === '23505') {
        throw new AppException({ code: 'CONFLICT', message: 'A pending override already exists for this evaluation', status: HttpStatus.CONFLICT });
      }
      throw err;
    }
  }

  async approve(overrideId: string, orgId: string, approvedBy: string, reason?: string) {
    const db = getDb();

    const [existing] = await db
      .select({
        requestedBy: policyOverrides.requestedBy,
        expiresAt: policyOverrides.expiresAt,
      })
      .from(policyOverrides)
      .where(and(
        eq(policyOverrides.id, overrideId),
        eq(policyOverrides.orgId, orgId),
      ))
      .limit(1);

    if (!existing) throw new AppException({ code: 'NOT_FOUND', message: 'Override not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    if (existing.expiresAt && existing.expiresAt < new Date()) throw new AppException({ code: 'FORBIDDEN', message: 'Override has expired', status: HttpStatus.FORBIDDEN, recoverable: false });
    if (existing.requestedBy && existing.requestedBy === approvedBy) throw new AppException({ code: 'FORBIDDEN', message: 'Cannot approve your own override request', status: HttpStatus.FORBIDDEN, recoverable: false });

    const [updated] = await db
      .update(policyOverrides)
      .set({
        status: 'approved',
        approvedBy,
        approvalReason: reason,
        resolvedAt: new Date(),
        expiresAt: new Date(Date.now() + OVERRIDE_DURATION_HOURS * 60 * 60 * 1000),
      })
      .where(and(
        eq(policyOverrides.id, overrideId),
        eq(policyOverrides.orgId, orgId),
        eq(policyOverrides.status, 'pending'),
      ))
      .returning();

    if (!updated) throw new AppException({ code: 'NOT_FOUND', message: 'Override not found or already resolved', status: HttpStatus.NOT_FOUND, recoverable: false });

    const evalResult = await db
      .update(policyEvaluations)
      .set({
        overrideBy: approvedBy,
        overrideReason: reason ?? 'Override approved',
      })
      .where(and(
        eq(policyEvaluations.id, updated.evaluationId),
        eq(policyEvaluations.orgId, orgId),
      ))
      .returning({ id: policyEvaluations.id });

    if (evalResult.length === 0) {
      log.warn({ overrideId, evaluationId: updated.evaluationId, orgId }, 'Override approved but evaluation not found');
    }

    try {
      await this.integrationsService.executeAction(orgId, 'github', 'set_commit_status', {
        sha: updated.sha,
        state: 'success',
        context: 'TinyOps/override',
        description: 'Override approved',
      }, { repo: updated.repo });
    } catch {
      // best-effort
    }

    try {
      const [policy] = await db
        .select({ slug: policies.slug })
        .from(policies)
        .where(eq(policies.id, updated.policyId))
        .limit(1);

      if (policy) {
        await this.integrationsService.executeAction(orgId, 'github', 'set_commit_status', {
          sha: updated.sha,
          state: 'success',
          context: `TinyOps/${policy.slug}`,
          description: 'Override approved — error cleared.',
        }, { repo: updated.repo });
      }
    } catch {
      // best-effort
    }

    try {
      await this.integrationsService.executeAction(orgId, 'github', 'pr_comment', {
        body: `**TinyOps Override Approved**\n\nOverride approved. Commit status updated to passing.${reason ? `\n\nReason: ${reason}` : ''}`,
        number: updated.prNumber,
      }, { repo: updated.repo });
    } catch {
      // best-effort
    }

    return updated;
  }

  async deny(overrideId: string, orgId: string, resolvedBy: string, reason?: string) {
    const db = getDb();

    // Pre-check expiry (expiresAt is immutable — no TOCTOU risk)
    const [existing] = await db
      .select({ expiresAt: policyOverrides.expiresAt })
      .from(policyOverrides)
      .where(and(
        eq(policyOverrides.id, overrideId),
        eq(policyOverrides.orgId, orgId),
      ))
      .limit(1);

    if (!existing) throw new AppException({ code: 'NOT_FOUND', message: 'Override not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    if (existing.expiresAt && existing.expiresAt < new Date()) {
      throw new AppException({ code: 'FORBIDDEN', message: 'Override has expired', status: HttpStatus.FORBIDDEN, recoverable: false });
    }

    const [updated] = await db
      .update(policyOverrides)
      .set({
        status: 'denied',
        approvedBy: resolvedBy,
        approvalReason: reason,
        resolvedAt: new Date(),
      })
      .where(and(
        eq(policyOverrides.id, overrideId),
        eq(policyOverrides.orgId, orgId),
        eq(policyOverrides.status, 'pending'),
      ))
      .returning();

    if (!updated) throw new AppException({ code: 'NOT_FOUND', message: 'Override not found or already resolved', status: HttpStatus.NOT_FOUND, recoverable: false });

    try {
      await this.integrationsService.executeAction(orgId, 'github', 'pr_comment', {
        body: `**TinyOps Override Denied**\n\nOverride request was denied.${reason ? `\n\nReason: ${reason}` : ''}\n\nPlease update your PR to meet the policy requirements, or submit a new override request with additional context.`,
        number: updated.prNumber,
      }, { repo: updated.repo });
    } catch {
      // best-effort
    }

    return updated;
  }

  async listByPolicy(policyId: string, orgId: string) {
    const db = getDb();
    return db
      .select()
      .from(policyOverrides)
      .where(and(
        eq(policyOverrides.policyId, policyId),
        eq(policyOverrides.orgId, orgId),
      ))
      .orderBy(desc(policyOverrides.createdAt))
      .limit(50);
  }

  async findById(id: string, orgId: string) {
    const db = getDb();
    const [override] = await db
      .select()
      .from(policyOverrides)
      .where(and(
        eq(policyOverrides.id, id),
        eq(policyOverrides.orgId, orgId),
      ))
      .limit(1);
    if (!override) throw new AppException({ code: 'NOT_FOUND', message: 'Override not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    return override;
  }

  async expireManualOverrides() {
    const db = getDb();
    const fourHoursAgo = new Date(Date.now() - 4 * 60 * 60 * 1000);

    const expired = await db
      .select()
      .from(policyOverrides)
      .where(and(
        eq(policyOverrides.status, 'pending'),
        lte(policyOverrides.createdAt, fourHoursAgo),
      ))
      .limit(50);

    let processed = 0;
    for (const override of expired) {
      try {
        const [updated] = await db
          .update(policyOverrides)
          .set({ status: 'approved', approvedBy: null, approvalReason: 'Auto-approved: no response within 4 hours', resolvedAt: new Date() })
          .where(and(eq(policyOverrides.id, override.id), eq(policyOverrides.status, 'pending')))
          .returning({ id: policyOverrides.id });

        if (!updated) continue;

        await this.integrationsService.executeAction(override.orgId, 'github', 'set_commit_status', {
          sha: override.sha,
          state: 'success',
          context: 'TinyOps/override',
          description: 'Auto-approved: awaiting review timed out after 4 hours',
        }, { repo: override.repo });

        const [policy] = await db
          .select({ slug: policies.slug })
          .from(policies)
          .where(eq(policies.id, override.policyId))
          .limit(1);

        if (policy) {
          await this.integrationsService.executeAction(override.orgId, 'github', 'set_commit_status', {
            sha: override.sha,
            state: 'success',
            context: `TinyOps/${policy.slug}`,
            description: 'Auto-approved: awaiting review timed out after 4 hours',
          }, { repo: override.repo });
        }
        processed++;
      } catch (err) {
        log.error({ err, overrideId: override.id }, 'Failed to expire manual override');
      }
    }

    if (processed > 0) {
      log.info({ processed, total: expired.length }, 'Expired manual overrides');
    }
    return { processed };
  }
}
