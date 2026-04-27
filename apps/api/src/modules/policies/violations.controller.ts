import { Controller, Get, Param, NotFoundException, BadRequestException } from '@nestjs/common';
import { getDb, policyEvaluations, policies } from '@tinyops/db';
import { eq } from 'drizzle-orm';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller('api/violations')
export class ViolationsController {
  @Get(':evaluationId')
  async getViolation(@Param('evaluationId') evaluationId: string) {
    if (!UUID_REGEX.test(evaluationId)) {
      throw new BadRequestException('Invalid evaluation ID format');
    }

    const db = getDb();

    const [evaluation] = await db
      .select()
      .from(policyEvaluations)
      .where(eq(policyEvaluations.id, evaluationId))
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
      .where(eq(policies.id, evaluation.policyId))
      .limit(1);

    const enforcementLabel =
      policy?.enforcementLevel === 'advisory' ? 'Observe'
      : policy?.enforcementLevel === 'warn' ? 'Warn'
      : policy?.enforcementLevel === 'block' ? 'Require'
      : 'Unknown';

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
    };
  }
}
