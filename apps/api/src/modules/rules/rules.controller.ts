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
  HttpStatus,
} from '@nestjs/common';
import { AppException } from '../../common/app-exception';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Audit } from '../../common/interceptors/audit.interceptor';
import { RulesService } from './rules.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { ConditionService, unwrapConditionData } from '../engine/condition.service';
import { ActionService } from '../engine/action.service';
import { ExecutionsService } from '../executions/executions.service';
import { WebhookDeliveriesService } from '../webhooks/webhook-deliveries.service';
import { WebhookService } from '../webhooks/webhook.service';
import { WebhookRateLimiter } from '../webhooks/webhook-rate-limiter';
import { z } from 'zod';
import type { PlanType, ConditionConfig, RuleMode, RuleResponse } from '@tinyops/shared';
import { paginationSchema, limitOffsetSchema, prioritizeRulesSchema, parseConditionConfig, parseActionConfig, WARNING_REASONS } from '@tinyops/shared';
import type { ValidationWarning } from '@tinyops/shared';
import { validate } from '../../common/validate';
import { ruleBodySchema, hmacToggleSchema, webhookRateLimitSchema } from './dto/rule-body.dto';

const setModeSchema = z.object({
  mode: z.enum(['disabled', 'shadow', 'live'], {
    errorMap: () => ({ message: 'mode must be one of: disabled, shadow, live' }),
  }),
});

function toRuleResponse(rule: Record<string, unknown>): RuleResponse {
  const { previousWebhookSecret: _, ...response } = rule as Record<string, unknown> & { previousWebhookSecret?: unknown };
  return response as unknown as RuleResponse;
}

@Controller('api/rules')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class RulesController {
  constructor(
    private readonly rulesService: RulesService,
    private readonly organizationsService: OrganizationsService,
    private readonly integrationsService: IntegrationsService,
    private readonly conditionService: ConditionService,
    private readonly actionService: ActionService,
    private readonly executionsService: ExecutionsService,
    private readonly deliveriesService: WebhookDeliveriesService,
    private readonly webhookService: WebhookService,
    private readonly rateLimiter: WebhookRateLimiter,
  ) {}

  @Post()
  @Audit({ action: 'rule.created', resourceType: 'rule' })
  async create(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const { yaml } = validate(ruleBodySchema, body);
    const org = await this.organizationsService.findById(req.user.orgId);
    const result = await this.rulesService.create(
      req.user.orgId,
      yaml,
      (org?.plan ?? 'free') as PlanType,
      req.user.userId,
      req.user.orgRole,
    );
    const { warnings, ...rule } = result;
    return { ...toRuleResponse(rule), warnings };
  }

  @Get('health-counts')
  async getHealthCounts(@Req() req: AuthenticatedRequest) {
    return this.rulesService.getHealthCounts(req.user.orgId);
  }

  @Get()
  async list(
    @Req() req: AuthenticatedRequest,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const { page: p, pageSize: ps } = validate(paginationSchema, { page: page ?? 1, pageSize: pageSize ?? 20 });
    const result = await this.rulesService.findByOrg(
      req.user.orgId,
      p,
      ps,
    );

    const warnings: ValidationWarning[] = [];
    const degradedRuleIds: string[] = [];
    for (const rule of result.data) {
      const cc = parseConditionConfig(rule.conditionConfig, { ruleId: rule.id, ruleName: rule.name });
      const ac = parseActionConfig(rule.actionConfig, { ruleId: rule.id, ruleName: rule.name });
      if (!cc.success) {
        degradedRuleIds.push(rule.id);
        warnings.push({
          ruleId: rule.id,
          ruleName: rule.name,
          field: 'conditionConfig',
          reason: WARNING_REASONS.INVALID_CONFIG,
          detail: cc.failure.zodErrors.map(e => e.message).join('; '),
          lastSuccessful: null,
        });
      }
      if (!ac.success) {
        if (!degradedRuleIds.includes(rule.id)) degradedRuleIds.push(rule.id);
        warnings.push({
          ruleId: rule.id,
          ruleName: rule.name,
          field: 'actionConfig',
          reason: WARNING_REASONS.INVALID_CONFIG,
          detail: ac.failure.zodErrors.map(e => e.message).join('; '),
          lastSuccessful: null,
        });
      }
    }

    if (degradedRuleIds.length > 0) {
      const lastSuccessMap = await this.executionsService.getLastSuccessfulByRuleIds(degradedRuleIds);
      for (const warning of warnings) {
        warning.lastSuccessful = lastSuccessMap.get(warning.ruleId)?.toISOString() ?? null;
      }
    }

    return { ...result, data: result.data.map(toRuleResponse), warnings };
  }

  @Get(':id/confidence')
  async getConfidence(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
    if (!rule) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const org = await this.organizationsService.findById(req.user.orgId);
    const plan = (org?.plan ?? 'free') as PlanType;

    const requiredRuns = plan === 'team' || plan === 'business' ? 3 : plan === 'pro' ? 5 : 10;
    const shadowStats = await this.executionsService.getShadowStats(id);

    return {
      mode: rule.mode,
      successCount: rule.shadowSuccessCount ?? 0,
      evaluationCount: rule.shadowEvaluationCount ?? 0,
      requiredRuns,
      totalShadowRuns: shadowStats.total,
      failedRuns: shadowStats.failed,
      lastShadowRun: shadowStats.lastRun,
      readyToGoLive: (rule.shadowSuccessCount ?? 0) >= requiredRuns,
    };
  }

  @Get(':id/shadow-log')
  async getShadowLog(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const pagination = validate(paginationSchema, {
      page: page ?? 1,
      pageSize: pageSize ?? 20,
    });
    return this.executionsService.findByOrgId(req.user.orgId, {
      ruleId: id,
      mode: 'shadow',
      page: pagination.page,
      pageSize: pagination.pageSize,
    });
  }

  @Get(':id/evaluations')
  async getEvaluations(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Query('limit') limitParam?: string,
    @Query('before') before?: string,
  ) {
    const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
    if (!rule) return { evaluations: [] };
    const limit = validate(z.coerce.number().int().min(1).max(100).default(30), limitParam ?? 30);
    const evaluations = await this.executionsService.findByRule(rule.id, req.user.orgId, limit, before);
    return { evaluations };
  }

  @Get(':id')
  async findOne(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
    if (!rule) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    return toRuleResponse(rule);
  }

  @Put(':id')
  @Audit({
    action: 'rule.edited',
    resourceType: 'rule',
    getMetadata: (_body, result) => ({ updatedFields: ['yamlSource'] }),
  })
  async update(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const { yaml } = validate(ruleBodySchema, body);
    const role = req.user.orgRole;

    if (!['owner', 'admin'].includes(role)) {
      const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
      if (!rule) {
        throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });
      }
      if (rule.createdBy !== req.user.userId) {
        throw new AppException({
          code: 'FORBIDDEN',
          message: 'You can only edit rules you created. Contact an admin to modify this rule.',
          status: HttpStatus.FORBIDDEN,
          recoverable: false,
        });
      }
      if (rule.mode === 'live') {
        throw new AppException({
          code: 'FORBIDDEN',
          message: 'Only admins can edit live rules. Request admin approval to make changes.',
          status: HttpStatus.FORBIDDEN,
          recoverable: false,
        });
      }
    }

    const org = await this.organizationsService.findById(req.user.orgId);
    const result = await this.rulesService.update(id, req.user.orgId, yaml, (org?.plan ?? 'free') as PlanType, req.user.userId);
    const { warnings, ...rule } = result;
    return { ...toRuleResponse(rule), warnings };
  }

  @Delete(':id')
  @Roles('owner', 'admin')
  @Audit({
    action: 'rule.deleted',
    resourceType: 'rule',
    getMetadata: (_body, result) => ({ deletedRule: (result as { name?: string })?.name ?? 'unknown' }),
  })
  async delete(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const result = await this.rulesService.delete(id, req.user.orgId);
    return toRuleResponse(result);
  }

  @Post(':id/toggle')
  @Audit({ action: 'rule.toggled', resourceType: 'rule' })
  async toggle(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const role = req.user.orgRole;

    if (!['owner', 'admin'].includes(role)) {
      const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
      if (!rule) {
        throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });
      }
      if (rule.createdBy !== req.user.userId) {
        throw new AppException({
          code: 'FORBIDDEN',
          message: 'You can only toggle rules you created.',
          status: HttpStatus.FORBIDDEN,
          recoverable: false,
        });
      }
      const targetMode = rule.mode === 'disabled' ? 'live' : 'disabled';
      if (targetMode === 'live') {
        throw new AppException({
          code: 'FORBIDDEN',
          message: 'Only admins can activate rules to live mode. Use the state control to switch between shadow and disabled.',
          status: HttpStatus.FORBIDDEN,
          recoverable: false,
        });
      }
      if (rule.mode === 'live') {
        throw new AppException({
          code: 'FORBIDDEN',
          message: 'Only admins can toggle live rules.',
          status: HttpStatus.FORBIDDEN,
          recoverable: false,
        });
      }
    }

    const result = await this.rulesService.toggle(id, req.user.orgId);
    const { warnings, ...rule } = result;
    return { ...toRuleResponse(rule), warnings };
  }

  @Post(':id/state')
  @Audit({
    action: 'rule.mode_changed',
    resourceType: 'rule',
    getMetadata: (body) => ({ after: { mode: (body as { mode?: string })?.mode } }),
  })
  async setState(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: { mode: string },
  ) {
    const { mode } = validate(setModeSchema, body);
    const role = req.user.orgRole;

    if (!['owner', 'admin'].includes(role)) {
      if (mode === 'live') {
        throw new AppException({
          code: 'FORBIDDEN',
          message: 'Only admins can activate rules to live mode. Request admin approval.',
          status: HttpStatus.FORBIDDEN,
          recoverable: false,
        });
      }
      const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
      if (!rule) {
        throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });
      }
      if (rule.createdBy !== req.user.userId) {
        throw new AppException({
          code: 'FORBIDDEN',
          message: 'You can only change the state of rules you created.',
          status: HttpStatus.FORBIDDEN,
          recoverable: false,
        });
      }
      if (rule.mode === 'live') {
        throw new AppException({
          code: 'FORBIDDEN',
          message: 'Only admins can change the state of live rules.',
          status: HttpStatus.FORBIDDEN,
          recoverable: false,
        });
      }
    }

    const result = await this.rulesService.setMode(id, req.user.orgId, mode);
    const { warnings, ...rule } = result;
    return { ...toRuleResponse(rule), warnings };
  }

  @Get(':id/deliveries')
  async getDeliveries(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
    if (!rule) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    return this.deliveriesService.findByRuleId(id, {
      ...validate(limitOffsetSchema, { limit: limit ?? 50, offset: offset ?? 0 }),
    });
  }

  @Get(':id/deliveries/last')
  async getLastDelivery(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
    if (!rule) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    const lastReceivedAt = await this.deliveriesService.getLastReceivedAt(id);
    return { lastReceivedAt: lastReceivedAt?.toISOString() ?? null };
  }

  @Get(':id/rate-limit/status')
  async getRateLimitStatus(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
    if (!rule) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    const limit = rule.webhookRateLimit ?? 60;
    return {
      ruleId: id,
      mode: this.rateLimiter.getMode(),
      limit,
      current: null,
      remaining: null,
      resetsAt: null,
    };
  }

  @Put(':id/rate-limit')
  @Roles('owner', 'admin')
  async updateRateLimit(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
    if (!rule) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    const { webhookRateLimit } = validate(webhookRateLimitSchema, body);
    const org = await this.organizationsService.findById(req.user.orgId);
    if (org && webhookRateLimit !== null) {
      const { PLAN_LIMITS } = await import('@tinyops/shared');
      const planLimits = PLAN_LIMITS[org.plan as keyof typeof PLAN_LIMITS];
      const planMax = planLimits?.maxWebhookRatePerMinute ?? 60;
      if (planMax !== -1 && webhookRateLimit > planMax) {
        throw new AppException({ code: 'PLAN_LIMIT_EXCEEDED', message: `Your plan allows up to ${planMax} requests/min`, status: HttpStatus.FORBIDDEN, recoverable: true });
      }
    }
    await this.rulesService.updateRateLimit(id, req.user.orgId, webhookRateLimit);
    return { ok: true };
  }

  @Post(':id/rotate-secret')
  @Roles('owner', 'admin')
  async rotateSecret(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.rulesService.rotateWebhookSecret(id, req.user.orgId);
  }

  @Post(':id/hmac')
  @Roles('owner', 'admin')
  async setHmac(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const { enabled } = validate(hmacToggleSchema, body);
    return this.rulesService.setHmacSecret(id, req.user.orgId, enabled);
  }

  @Post(':id/retry-scheduler')
  @Roles('owner', 'admin')
  async retryScheduler(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const result = await this.rulesService.retrySchedulerRegistration(id, req.user.orgId);
    return toRuleResponse(result);
  }

  @Post(':id/test-webhook')
  async testWebhook(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
    if (!rule) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    if (!rule.webhookSecret) throw new AppException({ code: 'VALIDATION_FAILED', message: 'Rule is not a webhook rule', status: HttpStatus.BAD_REQUEST });
    return this.webhookService.receiveWebhook({
      ruleId: rule.id,
      secret: rule.webhookSecret,
      headers: {
        'content-type': 'application/json',
        'x-webhook-secret': rule.webhookSecret,
      },
      body: { event: 'test', source: 'tinyops', timestamp: new Date().toISOString() },
      bodySize: 100,
      sourceIp: '127.0.0.1',
    });
  }

  @Post(':id/test')
  async test(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
    if (!rule) return { message: 'Rule not found' };

    const role = req.user.orgRole;
    if (!['owner', 'admin'].includes(role)) {
      if (rule.createdBy !== req.user.userId) {
        throw new AppException({
          code: 'FORBIDDEN',
          message: 'Only the rule creator or admins can run test executions',
          status: HttpStatus.FORBIDDEN,
          recoverable: false,
        });
      }
    }

    const org = await this.organizationsService.findWithOwner(req.user.orgId);
    const conditionResult = parseConditionConfig(rule.conditionConfig, { ruleId: rule.id, ruleName: rule.name });
    const actionResult_ = parseActionConfig(rule.actionConfig, { ruleId: rule.id, ruleName: rule.name });

    if (actionResult_.success === false) {
      return {
        message: 'Rule has invalid action configuration',
        steps: [],
        success: false,
        configWarning: { field: 'actionConfig', detail: actionResult_.failure.zodErrors.map(e => e.message).join('; ') },
      };
    }
    const actionConfig = actionResult_.data;

    const steps: {
      type: string;
      label: string;
      status: 'success' | 'fail' | 'skip' | 'info';
      detail?: string;
      conditionDetail?: { check: string; operator: string; expectedValue: unknown; actualValue: unknown; passed: boolean };
      actionDetail?: { provider: string; method: string; summary: string; executed: boolean };
    }[] = [];

    try {
      let conditionData: unknown = null;
      if (rule.conditionConfig) {
        if (!conditionResult.success) {
          return {
            message: 'Rule has invalid condition configuration',
            steps: [],
            success: false,
            configWarning: { field: 'conditionConfig', detail: conditionResult.failure.zodErrors.map(e => e.message).join('; ') },
          };
        }
        const { provider, check, repo } = conditionResult.data;

        if (rule.triggerType === 'webhook') {
          steps.push({ type: 'condition_fetch', label: `Condition checks webhook payload field: ${check}`, status: 'info' });
          steps.push({ type: 'condition_eval', label: `Webhook conditions are evaluated when a real event arrives`, status: 'info' });
        } else {
          steps.push({ type: 'condition_fetch', label: `Fetching ${provider}.${check}`, status: 'info' });
          try {
            conditionData = await this.integrationsService.fetchData(req.user.orgId, provider, check, { repo });
            steps.push({ type: 'condition_fetch', label: `Got value: ${JSON.stringify(conditionData)}`, status: 'success' });
          } catch (e) {
            steps.push({ type: 'condition_fetch', label: `Failed to fetch data`, status: 'fail', detail: (e as Error).message });
            return { message: 'Test failed at condition check', steps, success: false };
          }

          let evaluationData = conditionData;
          if (Array.isArray(conditionData)) {
            const matchingItems = conditionData.filter((item) => this.conditionService.evaluate(conditionResult.data, item).passed);
            if (matchingItems.length === 0) {
              steps.push({ type: 'condition_eval', label: `Condition failed — 0 of ${conditionData.length} PRs matched`, status: 'skip', conditionDetail: { check, operator: conditionResult.data.operator, expectedValue: conditionResult.data.value, actualValue: conditionData.length + ' PRs evaluated, none matched', passed: false } });
              return { message: 'Condition did not pass', steps, success: false };
            }
            steps.push({ type: 'condition_eval', label: `Condition passed — ${matchingItems.length} of ${conditionData.length} PRs matched`, status: 'success', conditionDetail: { check, operator: conditionResult.data.operator, expectedValue: conditionResult.data.value, actualValue: matchingItems.length + ' PRs matched', passed: true } });
            evaluationData = matchingItems[0];
          } else {
            const result = this.conditionService.evaluate(conditionResult.data, evaluationData);
            const conditionDetail = {
              check,
              operator: conditionResult.data.operator,
              expectedValue: conditionResult.data.value,
              actualValue: result.actualValue,
              passed: result.passed,
            };
            if (result.passed) {
              steps.push({ type: 'condition_eval', label: `Condition passed`, status: 'success', conditionDetail });
            } else {
              steps.push({ type: 'condition_eval', label: `Condition failed — action skipped`, status: 'skip', conditionDetail });
              return { message: 'Condition did not pass', steps, success: false };
            }
          }
          conditionData = evaluationData;
        }
      } else {
        steps.push({ type: 'trigger', label: 'No condition configured', status: 'info' });
      }

      const { result: conditionResult_, meta: conditionMeta } = unwrapConditionData(conditionData);
      const templateContext = {
        condition: { result: conditionResult_, ...(conditionMeta?.pr && { pr: conditionMeta.pr }) },
        trigger: { data: {} },
        org: org ? { owner: { email: org.owner.email } } : undefined,
        rule: { name: rule.name },
        now: new Date().toISOString(),
      };
      const { resolved: resolvedParams, unresolvedVars } = this.actionService.resolveTemplates(
        actionConfig.params,
        templateContext,
      );
      if (conditionMeta?.pr?.number) {
        resolvedParams.pr_number = conditionMeta.pr.number;
      }
      steps.push({ type: 'action', label: `Calling ${actionConfig.provider}.${actionConfig.method}`, status: 'info' });

      const actionResult = await this.integrationsService.executeAction(
        req.user.orgId,
        actionConfig.provider,
        actionConfig.method,
        resolvedParams,
        { repo: actionConfig.repo },
      );

      const resultData = actionResult as { success?: boolean; data?: unknown };
      const summary = this.summarizeAction(actionConfig.provider, actionConfig.method, resultData.data);
      const actionDetail = { provider: actionConfig.provider, method: actionConfig.method, summary, executed: true };
      if (resultData.success) {
        steps.push({ type: 'action', label: 'Action completed successfully', status: 'success', detail: summary, actionDetail });
      } else {
        steps.push({ type: 'action', label: 'Action failed', status: 'fail', detail: (actionResult as { error?: string }).error, actionDetail: { ...actionDetail, executed: true } });
      }

      return { message: resultData.success ? 'Test passed' : 'Action failed', steps, success: resultData.success, unresolvedVars };
    } catch (e) {
      steps.push({ type: 'action', label: 'Unexpected error', status: 'fail' as const, detail: (e as Error).message });
      return { message: `Test failed`, steps, success: false };
    }
  }

  private summarizeAction(provider: string, method: string, data: unknown): string {
    const d = data as Record<string, unknown> | undefined;
    if (provider === 'github' && method === 'create_issue') {
      return `Created issue #${d?.number ?? '?'} on GitHub`;
    }
    if (provider === 'github' && method === 'pr_comment') {
      return 'Comment posted on PR';
    }
    if (provider === 'github' && method === 'add_label') {
      return 'Label added';
    }
    if (provider === 'slack') {
      return `Message sent to ${d?.channel ?? 'Slack'}`;
    }
    if (provider === 'email') {
      return `Email sent to ${d?.to ?? 'recipient'}`;
    }
    if (provider === 'vercel' && method === 'redeploy') {
      return 'Redeployment triggered';
    }
    return `${provider}.${method} executed`;
  }

  @Post('prioritize')
  @Roles('owner', 'admin')
  async prioritizeRules(
    @Body() body: Record<string, unknown>,
    @Req() req: AuthenticatedRequest,
  ) {
    const { keepIds } = validate(prioritizeRulesSchema, body);
    await this.rulesService.prioritizeForDowngrade(req.user.orgId, keepIds);
    return { success: true };
  }

  @Post('restore-downgraded')
  @Roles('owner', 'admin')
  async restoreDowngraded(@Req() req: AuthenticatedRequest) {
    const result = await this.rulesService.restoreDowngradedRules(req.user.orgId);
    return { success: true, ...result };
  }
}
