import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
  Req,
  HttpCode,
} from '@nestjs/common';
import { z } from 'zod';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Audit } from '../../common/interceptors/audit.interceptor';
import { validate } from '../../common/validate';
import { AppException } from '../../common/app-exception';
import { logger as rootLogger } from '../../common/logger';
import { PoliciesService } from './policies.service';
import { EnforcementService } from './enforcement.service';
import { PolicyEvaluationQueueService } from './policy-evaluation-queue.service';
import { POLICY_TEMPLATES, createPolicySchema, updatePolicySchema, policyConditionGroupSchema, paginationSchema, parseConditionConfig, WARNING_REASONS } from '@tinyops/shared';
import type { ValidationWarning } from '@tinyops/shared';
import { duplicatePolicySchema } from './dto/duplicate-policy.dto';

const log = rootLogger.child({ service: 'PoliciesController' });

@Controller('api/policies')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class PoliciesController {
  private readonly retryTimestamps = new Map<string, number>();

  constructor(
    private readonly policiesService: PoliciesService,
    private readonly enforcementService: EnforcementService,
    private readonly evalQueueService: PolicyEvaluationQueueService,
  ) {}

  private checkRateLimit(key: string, windowMs: number): boolean {
    const now = Date.now();
    for (const [k, ts] of this.retryTimestamps) {
      if (now - ts > windowMs) {
        this.retryTimestamps.delete(k);
      }
    }
    if (this.retryTimestamps.size > 10_000) {
      this.retryTimestamps.clear();
    }
    const lastRetry = this.retryTimestamps.get(key);
    if (lastRetry && now - lastRetry < windowMs) {
      return false;
    }
    this.retryTimestamps.set(key, now);
    return true;
  }

  @Get('templates')
  getTemplates() {
    return POLICY_TEMPLATES;
  }

  @Get('attention-count')
  async getAttentionCount(@Req() req: AuthenticatedRequest) {
    const count = await this.policiesService.getAttentionCount(req.user.orgId);
    return { count };
  }

  @Post('validate-conditions')
  async validateConditions(
    @Req() req: AuthenticatedRequest,
    @Body() body: { conditions: { logic: string; conditions: Array<{ provider: string; check: string }> } },
  ) {
    const { conditions } = validate(
      z.object({ conditions: policyConditionGroupSchema }),
      body,
    );
    const warnings = await this.policiesService.validateConditionProviders(req.user.orgId, conditions);
    return { warnings };
  }

  @Post()
  @Audit({ action: 'policy.created', resourceType: 'policy' })
  async create(@Req() req: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    const input = validate(createPolicySchema, body);
    return this.policiesService.create(req.user.orgId, input);
  }

  @Get('summary')
  async getSummary(@Req() req: AuthenticatedRequest) {
    return this.policiesService.getSummary(req.user.orgId);
  }

  @Get('error-trend')
  async getErrorTrend(@Req() req: AuthenticatedRequest) {
    return this.policiesService.getRecentErrorTrend(req.user.orgId);
  }

  @Get('health-status')
  async getHealthStatus(@Req() req: AuthenticatedRequest) {
    return this.policiesService.getHealthStatus(req.user.orgId);
  }

  @Get('enforcement-health')
  @Roles('owner', 'admin')
  async getEnforcementHealth(@Req() req: AuthenticatedRequest) {
    return this.policiesService.getEnforcementHealth(req.user.orgId);
  }

  @Get()
  async findAll(
    @Req() req: AuthenticatedRequest,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('filter') filter?: string,
    @Query('search') search?: string,
    @Query('repo') repo?: string,
  ) {
    const result = await this.policiesService.findAll(req.user.orgId, {
      ...validate(paginationSchema, { page: page ?? 1, pageSize: pageSize ?? 20 }),
      filter,
      search,
      repo,
    });

    const warnings: ValidationWarning[] = [];
    for (const policy of result.data) {
      if (policy.conditions?.conditions) {
        for (const condition of policy.conditions.conditions) {
          const parsed = parseConditionConfig(condition, { ruleId: policy.id, ruleName: policy.name });
          if (!parsed.success) {
            warnings.push({
              ruleId: policy.id,
              ruleName: policy.name,
              field: 'conditions',
              reason: WARNING_REASONS.INVALID_CONFIG,
              detail: parsed.failure.zodErrors.map(e => e.message).join('; '),
              lastSuccessful: null,
            });
            break;
          }
        }
      }
    }

    return { ...result, warnings };
  }

  @Get('stale-checks')
  async getStaleChecks(@Req() req: AuthenticatedRequest) {
    return this.evalQueueService.getStaleChecks(req.user.orgId);
  }

  @Get('unhardened-count')
  async getUnhardenedCount(@Req() req: AuthenticatedRequest) {
    return this.policiesService.getUnhardenedCount(req.user.orgId);
  }

  @Post('bulk/harden')
  @Roles('owner', 'admin')
  async hardenAllPolicies(@Req() req: AuthenticatedRequest) {
    return this.policiesService.hardenAllPolicies(req.user.orgId);
  }

  @Get(':id')
  async findById(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.policiesService.findById(id, req.user.orgId);
  }

  @Put(':id')
  @Audit({ action: 'policy.edited', resourceType: 'policy' })
  async update(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    await this.policiesService.findById(id, req.user.orgId);
    const input = validate(updatePolicySchema, body);
    return this.policiesService.update(id, req.user.orgId, input);
  }

  @Delete(':id')
  @Roles('owner', 'admin')
  @Audit({ action: 'policy.deleted', resourceType: 'policy' })
  @HttpCode(204)
  async delete(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    await this.policiesService.findById(id, req.user.orgId);
    await this.policiesService.delete(id);
  }

  @Post(':id/activate')
  @Audit({ action: 'policy.activated', resourceType: 'policy' })
  async activate(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    await this.policiesService.findById(id, req.user.orgId);
    return this.policiesService.activate(id);
  }

  @Post(':id/deactivate')
  @Audit({ action: 'policy.deactivated', resourceType: 'policy' })
  async deactivate(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    await this.policiesService.findById(id, req.user.orgId);
    return this.policiesService.deactivate(id);
  }

  @Post(':id/promote')
  @Roles('owner', 'admin')
  @Audit({
    action: 'policy.promoted',
    resourceType: 'policy',
    getResourceId: (_body, result) => (result as { id?: string })?.id ?? null,
    getResourceName: (_body, result) => (result as { name?: string })?.name ?? null,
  })
  async promote(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    await this.policiesService.findById(id, req.user.orgId);
    return this.policiesService.promote(id, req.user.orgId);
  }

  @Post(':id/reset-circuit-breaker')
  @Audit({ action: 'policy.circuit_breaker_reset', resourceType: 'policy' })
  async resetCircuitBreaker(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    await this.policiesService.findById(id, req.user.orgId);
    await this.policiesService.resetCircuitBreaker(id);
    return { reset: true };
  }

  @Get(':id/evaluations')
  async getEvaluations(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    await this.policiesService.findById(id, req.user.orgId);
    const pagination = validate(paginationSchema, { page: page ?? 1, pageSize: pageSize ?? 20 });
    return this.policiesService.getEvaluations(
      id,
      req.user.orgId,
      pagination.page,
      pagination.pageSize,
    );
  }

  @Post(':id/test-evaluate')
  async testEvaluate(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const { limit, state } = validate(z.object({
      limit: z.number().int().min(1).max(20).optional().default(10),
      state: z.enum(['open', 'merged']).optional().default('open'),
    }), body);
    await this.policiesService.findById(id, req.user.orgId);
    return this.enforcementService.dryRunPolicy(req.user.orgId, id, limit, state);
  }

  @Post(':id/duplicate')
  @Roles('owner', 'admin')
  @Audit({ action: 'policy.duplicated', resourceType: 'policy' })
  async duplicate(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const { name } = validate(duplicatePolicySchema, body);
    return this.policiesService.duplicate(id, req.user.orgId, name);
  }

  @Post('bulk-action')
  @Audit({
    action: 'policy.bulk_action',
    resourceType: 'policy',
    getMetadata: (body: unknown, _result: unknown) => {
      const b = body as { policyIds: string[]; action: string };
      return { policyIds: b.policyIds, bulkAction: b.action, count: b.policyIds.length };
    },
  })
  async bulkAction(
    @Req() req: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    const { policyIds, action } = validate(
      z.object({
        policyIds: z.array(z.string()).min(1).max(50),
        action: z.enum(['activate', 'deactivate', 'delete']),
      }),
      body,
    );
    if (action === 'delete') {
      const role = req.user.orgRole;
      if (!['owner', 'admin'].includes(role)) {
        log.warn(
          { userId: req.user.userId, orgId: req.user.orgId, role, policyCount: policyIds.length },
          'Bulk delete denied',
        );
        throw new AppException({
          code: 'FORBIDDEN',
          message: 'This action requires the owner or admin role',
          status: 403,
        });
      }
    }
    return this.policiesService.bulkAction(req.user.orgId, policyIds, action);
  }

  @Post('pause-all')
  @Roles('owner', 'admin')
  @Audit({ action: 'policy.paused_all', resourceType: 'policy' })
  async pauseAll(@Req() req: AuthenticatedRequest) {
    await this.policiesService.pauseAll(req.user.orgId);
    return { paused: true };
  }

  @Post('resume-all')
  @Roles('owner', 'admin')
  @Audit({ action: 'policy.resumed_all', resourceType: 'policy' })
  async resumeAll(@Req() req: AuthenticatedRequest) {
    await this.policiesService.resumeAll(req.user.orgId);
    return { resumed: true };
  }

  @Post(':id/retry-evaluation')
  @Roles('owner', 'admin')
  @Audit({ action: 'policy.evaluation_retried', resourceType: 'policy' })
  async retryEvaluation(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.evalQueueService.retryEvaluation(id, req.user.orgId);
  }

  @Post(':id/evaluations/:evalId/retry')
  @Roles('owner', 'admin', 'member')
  @Audit({ action: 'policy.evaluation_retried', resourceType: 'policy' })
  async retryPolicyEvaluation(
    @Param('id') policyId: string,
    @Param('evalId') evaluationId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const orgId = req.user.orgId;

    const evaluation = await this.policiesService.findEvaluation(evaluationId, orgId);
    if (!evaluation) {
      throw new AppException({
        code: 'NOT_FOUND',
        message: 'Evaluation not found',
        status: 404,
        recoverable: false,
      });
    }

    const rateLimitKey = `eval-retry:${orgId}:${evaluation.repo}:${evaluation.prNumber}:${evaluation.sha}`;
    if (!this.checkRateLimit(rateLimitKey, 30_000)) {
      throw new AppException({
        code: 'RATE_LIMITED',
        message: 'Please wait 30 seconds between retry attempts',
        status: 429,
        recoverable: true,
      });
    }

    const batch = await this.enforcementService.evaluatePoliciesForPR(
      orgId,
      evaluation.repo,
      evaluation.prNumber,
      evaluation.sha,
    );

    const policyResult = batch.results.find((r) => r.policyId === policyId);
    const otherBlockers = batch.results.filter(
      (r) => r.policyId !== policyId && !r.passed && r.enforcementLevel === 'block',
    );

    return {
      success: true,
      passed: policyResult?.passed ?? null,
      conditionResults: policyResult?.conditionResults ?? [],
      previouslyBlocked: !evaluation.passed,
      nowPassed: policyResult?.passed ?? false,
      autoRecovered: !evaluation.passed && (policyResult?.passed ?? false),
      otherPoliciesStillBlocking: otherBlockers.length,
      otherBlockingPolicies: otherBlockers.map((r) => r.policySlug),
    };
  }
}
