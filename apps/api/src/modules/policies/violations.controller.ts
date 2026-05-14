import { Controller, Get, Param, NotFoundException, BadRequestException, UseGuards, Req } from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { getDb, policyEvaluations, policies } from '@tinyops/db';
import { eq, and, sql } from 'drizzle-orm';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller('api/violations')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class ViolationsController {
  @Get(':evaluationId')
  async getViolation(
    @Req() req: AuthenticatedRequest,
    @Param('evaluationId') evaluationId: string,
  ) {
    if (!UUID_REGEX.test(evaluationId)) {
      throw new BadRequestException('Invalid evaluation ID format');
    }

    const db = getDb();
    const orgId = req.user.orgId;

    const [evaluation] = await db
      .select()
      .from(policyEvaluations)
      .where(and(
        eq(policyEvaluations.id, evaluationId),
        eq(policyEvaluations.orgId, orgId),
      ))
      .limit(1);

    if (!evaluation) throw new NotFoundException('Evaluation not found');

    const [policy] = await db
      .select({
        id: policies.id,
        name: policies.name,
        slug: policies.slug,
        description: policies.description,
        type: policies.type,
        enforcementLevel: policies.enforcementLevel,
        conditions: policies.conditions,
        message: policies.message,
      })
      .from(policies)
      .where(and(
        eq(policies.id, evaluation.policyId),
        eq(policies.orgId, orgId),
      ))
      .limit(1);

    const enforcementLabel =
      policy?.enforcementLevel === 'advisory' ? 'Observe'
      : policy?.enforcementLevel === 'warn' ? 'Warn'
      : policy?.enforcementLevel === 'block' ? 'Require'
      : 'Unknown';

    const [batchStats] = await db
      .select({
        total: sql<number>`count(*)::int`,
        errors: sql<number>`count(*) filter (where ${policyEvaluations.status} in ('error', 'timeout'))::int`,
      })
      .from(policyEvaluations)
      .where(
        and(
          eq(policyEvaluations.orgId, orgId),
          eq(policyEvaluations.repo, evaluation.repo),
          eq(policyEvaluations.prNumber, evaluation.prNumber),
          eq(policyEvaluations.sha, evaluation.sha),
        ),
      );

    return {
      evaluation: {
        id: evaluation.id,
        repo: evaluation.repo,
        prNumber: evaluation.prNumber,
        sha: evaluation.sha,
        passed: evaluation.passed,
        enforcementLevel: evaluation.enforcementLevel,
        conditionResults: evaluation.conditionResults,
        statusPosted: evaluation.statusPosted,
        violationMessage: evaluation.violationMessage,
        durationMs: evaluation.durationMs,
        evaluatedAt: evaluation.evaluatedAt,
      },
      policy: policy ? {
        id: policy.id,
        name: policy.name,
        slug: policy.slug,
        description: policy.description,
        type: policy.type,
        enforcementLevel: policy.enforcementLevel,
        enforcementLabel,
        message: policy.message,
      } : null,
      batchStats: {
        total: batchStats.total,
        evaluated: batchStats.total - batchStats.errors,
        errors: batchStats.errors,
      },
    };
  }
}
