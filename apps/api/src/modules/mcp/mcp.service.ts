import { Injectable, Inject, HttpStatus } from '@nestjs/common';
import type IORedis from 'ioredis';
import { RulesService } from '../rules/rules.service';
import { RuleParserService } from '../rules/rule-parser.service';
import { ExecutionsService } from '../executions/executions.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { OrgPlanService } from '../../common/services/org-plan.service';
import { ConditionService } from '../engine/condition.service';
import { AppException } from '../../common/app-exception';
import { BoundedMap } from '../../common/bounded-map';
import { getDb, rules } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { PLAN_LIMITS, RULE_MODES } from '@tinyops/shared';
import type { PlanType, RuleMode, Operator } from '@tinyops/shared';
import { randomBytes } from 'crypto';
import { logger } from '../../common/logger';

@Injectable()
export class McpService {
  private deleteTokenFallback = new BoundedMap<string, string>({
    maxSize: 100,
    ttlMs: 300_000,
    mode: 'count',
    name: 'mcp-delete-tokens',
  });

  constructor(
    private readonly rulesService: RulesService,
    private readonly ruleParser: RuleParserService,
    private readonly executionsService: ExecutionsService,
    private readonly integrationsService: IntegrationsService,
    private readonly orgPlanService: OrgPlanService,
    private readonly conditionService: ConditionService,
    @Inject('REDIS') private readonly redis: IORedis | null,
  ) {}

  async listRules(orgId: string, query: { page?: string; mode?: string; triggerType?: string }) {
    const page = Math.max(1, Number(query.page) || 1);
    const result = await this.rulesService.findByOrg(orgId, page, 20, {
      mode: query.mode,
      triggerType: query.triggerType,
    });
    return {
      ...result,
      data: result.data.map((rule) => ({
        ...rule,
        ...(rule.mode === RULE_MODES.SHADOW && {
          shadowProgress: { successCount: rule.shadowSuccessCount, evaluationCount: rule.shadowEvaluationCount },
        }),
      })),
    };
  }

  async getRule(orgId: string, ruleId: string) {
    const rule = await this.rulesService.findByIdAndOrg(ruleId, orgId);
    if (!rule) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    return rule;
  }

  async createRule(orgId: string, apiKeyId: string, yaml: string) {
    const plan = await this.orgPlanService.getPlan(orgId);
    const rule = await this.rulesService.create(orgId, yaml, plan, undefined, 'member');

    if (rule?.id) {
      const db = getDb();
      void db.update(rules)
        .set({ source: 'mcp' })
        .where(eq(rules.id, rule.id))
        .catch((err: unknown) => logger.error({ err, ruleId: rule.id }, 'Failed to tag MCP source'));
    }

    return rule;
  }

  async updateRule(orgId: string, ruleId: string, yaml: string) {
    const plan = await this.orgPlanService.getPlan(orgId);
    return this.rulesService.update(ruleId, orgId, yaml, plan);
  }

  async promoteRule(orgId: string, ruleId: string) {
    const rule = await this.rulesService.findByIdAndOrg(ruleId, orgId);
    if (!rule) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    if (rule.mode === RULE_MODES.LIVE) {
      return { ruleId, mode: 'live', message: 'Rule is already live.' };
    }
    if (rule.mode === RULE_MODES.DISABLED) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Cannot promote a disabled rule. Enable it first (set to shadow mode).', status: HttpStatus.BAD_REQUEST, recoverable: true });
    }

    const result = await this.rulesService.setMode(ruleId, orgId, RULE_MODES.LIVE as RuleMode);
    return { ...result, message: 'Rule promoted to live. It will now execute actions when triggered.' };
  }

  async setRuleMode(orgId: string, ruleId: string, mode: string) {
    const validModes = Object.values(RULE_MODES);
    if (!validModes.includes(mode as RuleMode)) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: `Invalid mode "${mode}". Must be one of: ${validModes.join(', ')}`, status: HttpStatus.BAD_REQUEST, recoverable: true });
    }
    const rule = await this.rulesService.findByIdAndOrg(ruleId, orgId);
    if (!rule) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    const result = await this.rulesService.setMode(ruleId, orgId, mode as RuleMode);
    return { ...result, message: `Rule mode changed to ${mode}.` };
  }

  async validateRule(yaml: string) {
    try {
      const parsed = this.ruleParser.parseOne(yaml);
      return { valid: true, parsed, hint: 'Use create_rule to save this rule (will start in shadow mode).' };
    } catch (err) {
      const errors = err instanceof Error && 'errors' in err
        ? (err as { errors: unknown[] }).errors
        : [err instanceof Error ? err.message : String(err)];
      return {
        valid: false,
        errors,
        hint: 'Read tinyops://rule-templates and tinyops://operators resources for valid YAML structure.',
      };
    }
  }

  async testRule(orgId: string, ruleId: string) {
    const rule = await this.rulesService.findByIdAndOrg(ruleId, orgId);
    if (!rule) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const conditionConfig = rule.conditionConfig as { provider?: string; check?: string; operator?: string; value?: unknown; repo?: string } | null;
    const actionConfig = rule.actionConfig as { provider?: string; method?: string; params?: Record<string, unknown> } | null;

    if (!conditionConfig?.provider || !conditionConfig?.check) {
      return {
        ruleId,
        result: 'no_condition',
        message: 'Rule has no condition — it fires on every trigger.',
        actionPayload: actionConfig,
        note: 'Dry run — no action was executed.',
      };
    }

    try {
      const currentValue = await this.integrationsService.fetchData(
        orgId,
        conditionConfig.provider,
        conditionConfig.check,
        { repo: conditionConfig.repo },
      );
      const operator: Operator = (conditionConfig.operator as Operator) ?? 'eq';
      const conditionResult = this.conditionService.evaluateWithDetails(
        {
          provider: conditionConfig.provider,
          check: conditionConfig.check,
          operator,
          value: conditionConfig.value as string | number | boolean | undefined,
        },
        currentValue,
      );
      const wouldFire = conditionResult.passed;
      return {
        ruleId,
        condition: conditionConfig,
        currentValue,
        wouldFire,
        conditionDetail: {
          check: conditionConfig.check,
          operator,
          expectedValue: conditionConfig.value,
          actualValue: conditionResult.actualValue,
          passed: conditionResult.passed,
          typeMismatch: conditionResult.typeMismatch,
          matchedItems: conditionResult.matchedItems,
        },
        actionPayload: wouldFire ? actionConfig : null,
        note: 'Dry run — no action was executed.',
      };
    } catch (err) {
      return { ruleId, result: 'error', error: String(err), message: 'Could not fetch condition data. Integration may be disconnected.' };
    }
  }

  async generateDeleteToken(orgId: string, ruleId: string) {
    const rule = await this.rulesService.findByIdAndOrg(ruleId, orgId);
    if (!rule) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const token = randomBytes(16).toString('hex');
    const tokenData = JSON.stringify({ ruleId, orgId });
    const ttlSeconds = 300;

    if (this.redis) {
      await this.redis.set(`mcp_del:${token}`, tokenData, 'EX', ttlSeconds);
    } else {
      this.deleteTokenFallback.set(token, tokenData);
    }

    return {
      token,
      expiresInSeconds: ttlSeconds,
      rule: { id: rule.id, name: rule.name, mode: rule.mode, lastRunAt: rule.lastRunAt },
    };
  }

  async executeDelete(orgId: string, ruleId: string, confirmationToken: string) {
    let raw: string | null = null;

    if (this.redis) {
      const redisKey = `mcp_del:${confirmationToken}`;
      raw = await this.redis.get(redisKey);
      if (raw) await this.redis.del(redisKey);
    } else {
      raw = this.deleteTokenFallback.get(confirmationToken) ?? null;
      if (raw) this.deleteTokenFallback.delete(confirmationToken);
    }

    if (!raw) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Invalid or expired confirmation token (5 min TTL). Call delete_rule again with only ruleId to get a new token.',
        status: HttpStatus.BAD_REQUEST,
        recoverable: true,
        details: { action: 'retry_without_token', ruleId },
      });
    }

    let tokenData: { ruleId: string; orgId: string };
    try {
      tokenData = JSON.parse(raw);
    } catch {
      logger.warn({ raw: raw.slice(0, 100) }, 'Corrupted delete token data in Redis');
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Confirmation token has expired or is invalid. Request a new token by calling delete_rule without a confirmationToken.',
        status: HttpStatus.BAD_REQUEST,
        recoverable: true,
        details: { action: 'call delete_rule without confirmationToken to get a fresh token' },
      });
    }
    if (tokenData.ruleId !== ruleId || tokenData.orgId !== orgId) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Confirmation token does not match this rule.', status: HttpStatus.BAD_REQUEST, recoverable: true });
    }

    return this.rulesService.delete(ruleId, orgId);
  }

  async listExecutions(orgId: string, query: { ruleId?: string; status?: string; page?: string; pageSize?: string }) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(50, Math.max(1, Number(query.pageSize) || 20));
    return this.executionsService.findByOrgId(orgId, { ruleId: query.ruleId, status: query.status, page, pageSize });
  }

  async getExecution(orgId: string, executionId: string) {
    const execution = await this.executionsService.findById(executionId);
    if (!execution || execution.orgId !== orgId) {
      throw new AppException({ code: 'NOT_FOUND', message: 'Execution not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    }
    return execution;
  }

  async getUsage(orgId: string, apiKeyId?: string) {
    const plan = await this.orgPlanService.getPlan(orgId);
    const limits = PLAN_LIMITS[plan];
    const executionsToday = await this.executionsService.countToday(orgId);
    const ruleCount = await this.rulesService.countByOrg(orgId);

    let apiKeyRateStatus: { rateLimitPerMinute: number; note: string } | undefined;
    if (apiKeyId) {
      apiKeyRateStatus = {
        rateLimitPerMinute: limits.maxApiCallsPerMinute,
        note: 'Per-minute rate limit for this API key.',
      };
    }

    return {
      plan,
      rules: { current: ruleCount, limit: limits.maxRules },
      executionsToday: { current: executionsToday, limit: limits.maxExecutionsPerDay },
      integrations: { limit: limits.integrations },
      apiKey: apiKeyRateStatus,
    };
  }

  async getProviders(orgId: string) {
    const integrations = await this.integrationsService.listByOrg(orgId);
    const providers = ['github', 'vercel', 'slack-notifications', 'email'];
    const result = [];

    for (const provider of providers) {
      const checks = this.integrationsService.getChecks(provider);
      const actions = this.integrationsService.getActions(provider);
      const connected = integrations.some((i: { provider: string }) => i.provider === provider);
      result.push({ provider, connected, checks, actions });
    }

    return result;
  }

  async getPlanLimits(orgId: string) {
    const plan = await this.orgPlanService.getPlan(orgId);
    return { plan, limits: PLAN_LIMITS[plan] };
  }

}
