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
import { POLICY_TEMPLATES, createPolicySchema, updatePolicySchema, policyConditionGroupSchema, paginationSchema } from '@tinyops/shared';

const log = rootLogger.child({ service: 'PoliciesController' });

@Controller('api/policies')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class PoliciesController {
  constructor(
    private readonly policiesService: PoliciesService,
    private readonly enforcementService: EnforcementService,
    private readonly evalQueueService: PolicyEvaluationQueueService,
  ) {}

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
    return this.policiesService.findAll(req.user.orgId, {
      ...validate(paginationSchema, { page: page ?? 1, pageSize: pageSize ?? 20 }),
      filter,
      search,
      repo,
    });
  }

  @Get('stale-checks')
  async getStaleChecks(@Req() req: AuthenticatedRequest) {
    return this.evalQueueService.getStaleChecks(req.user.orgId);
  }

  @Get('org-error-blocked-count')
  async getOrgErrorBlockedCount(@Req() req: AuthenticatedRequest) {
    return this.policiesService.getOrgErrorBlockedCount(req.user.orgId);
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
  @Audit({ action: 'policy.duplicated', resourceType: 'policy' })
  async duplicate(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: { name?: string },
  ) {
    return this.policiesService.duplicate(id, req.user.orgId, body.name);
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
  async pauseAll(@Req() req: AuthenticatedRequest) {
    await this.policiesService.pauseAll(req.user.orgId);
    return { paused: true };
  }

  @Post('resume-all')
  @Roles('owner', 'admin')
  async resumeAll(@Req() req: AuthenticatedRequest) {
    await this.policiesService.resumeAll(req.user.orgId);
    return { resumed: true };
  }

  @Get(':id/error-blocked-count')
  async getErrorBlockedCount(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    await this.policiesService.findById(id, req.user.orgId);
    return this.policiesService.getPolicyErrorBlockedCount(id, req.user.orgId);
  }

  @Post(':id/clear-error-blocks')
  @Roles('owner', 'admin')
  @Audit({ action: 'policy.error_blocks_cleared', resourceType: 'policy' })
  async clearErrorBlocks(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const policy = await this.policiesService.findById(id, req.user.orgId);
    return this.enforcementService.clearErrorBlockedEvaluations(
      id, req.user.orgId, policy.slug, req.user.userId,
    );
  }

  @Post(':id/retry-evaluation')
  async retryEvaluation(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.evalQueueService.retryEvaluation(id, req.user.orgId);
  }
}
