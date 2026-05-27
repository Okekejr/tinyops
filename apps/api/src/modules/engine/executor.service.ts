import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { OnEvent } from '@nestjs/event-emitter';
import { ConditionService, unwrapConditionData } from './condition.service';
import { ActionService, type TemplateContext } from './action.service';
import { ExecutionGuardService, TimeoutError } from './execution-guard.service';
import { ScheduleGuardService } from './schedule-guard.service';
import { ExecutionsService } from '../executions/executions.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RecipientResolver } from '../notifications/recipient-resolver';
import { SuppressionService } from '../notifications/suppression.service';
import { appConfig } from '../../common/app-config';
import { FailedOperationsService } from '../system/failed-operations.service';
import { BoundedMap } from '../../common/bounded-map';
import { CACHE_NAMES } from '../../common/cache-names';
import type { ActionResult, ScheduleGuard, IntegrationBridge } from '@tinyops/shared';
import { PLAN_LIMITS, RULE_MODES, EXECUTION_MODES, type PlanType, FAILED_OP_CATEGORIES, FAILED_OP_OPERATIONS, TIME_MS, parseConditionConfig, parseActionConfig, SKIP_REASONS } from '@tinyops/shared';
import { getDb, rules, organizations } from '@tinyops/db';
import { eq, sql, and } from 'drizzle-orm';
import { ProviderCheckUnavailableError } from '../integrations/errors';
import { logger as rootLogger } from '../../common/logger';

const log = rootLogger.child({ service: 'ExecutorService' });

export interface StoredRule {
  id: string;
  orgId: string;
  name: string;
  mode: string;
  triggerType: string;
  triggerConfig: Record<string, unknown>;
  conditionConfig: Record<string, unknown> | null;
  actionConfig: Record<string, unknown>;
  scheduleGuard?: ScheduleGuard | null;
  packId?: string | null;
  createdAt?: string;
  createdBy?: string | null;
}

@Injectable()
export class ExecutorService {
  private integrationBridge: IntegrationBridge | null = null;

  private static readonly GRACE_PERIOD_HOURS = 24;
  private static readonly GRACE_PERIOD_MS = ExecutorService.GRACE_PERIOD_HOURS * TIME_MS.ONE_HOUR;
  private static readonly SUPPRESSION_TTL_MS = 30 * TIME_MS.ONE_DAY;
  private static readonly OPEN_PRS_FIX_DEPLOYED_AT = new Date(appConfig.openPrsFixDeployedAt ?? '2026-05-08T00:00:00Z');

  constructor(
    private readonly conditionService: ConditionService,
    private readonly actionService: ActionService,
    private readonly executionGuardService: ExecutionGuardService,
    private readonly scheduleGuardService: ScheduleGuardService,
    private readonly executionsService: ExecutionsService,
    private readonly organizationsService: OrganizationsService,
    private readonly notificationsService: NotificationsService,
    private readonly recipientResolver: RecipientResolver,
    private readonly failedOperationsService: FailedOperationsService,
    private readonly suppressionService: SuppressionService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  setIntegrationBridge(bridge: IntegrationBridge) {
    this.integrationBridge = bridge;
  }

  async executeRule(
    rule: StoredRule,
    triggerData?: unknown,
    findRule?: (id: string) => Promise<StoredRule | null>,
  ): Promise<void> {
    const actualRule = findRule ? await findRule(rule.id) : rule;
    if (!actualRule || actualRule.mode === RULE_MODES.DISABLED) return;

    const planCompliant = await this.checkRulePlanCompliance(actualRule);
    if (!planCompliant) return;

    const limitAllowed = await this.checkExecutionLimit(actualRule.orgId);
    if (!limitAllowed) {
      log.debug({ orgId: actualRule.orgId, ruleId: actualRule.id }, 'Execution skipped — daily limit reached');
      return;
    }

    const execution = await this.executionsService.create({
      orgId: actualRule.orgId,
      ruleId: actualRule.id,
      triggerData,
      mode: actualRule.mode === RULE_MODES.SHADOW ? EXECUTION_MODES.SHADOW : EXECUTION_MODES.LIVE,
    });

    const org = await this.organizationsService.findWithOwner(actualRule.orgId);

    if (actualRule.scheduleGuard) {
      const guardResult = await this.scheduleGuardService.evaluate(actualRule, actualRule.orgId);
      if (!guardResult.allowed) {
        await this.executionsService.complete(execution.id, 'skipped', {
          conditionData: { timeSkipReason: guardResult.reason },
          conditionResult: false,
        });
        return;
      }
    }

    let outerConditionData: unknown = triggerData;
    let outerActionResult: Record<string, unknown> | undefined;

    try {
      await this.executionGuardService.execute(async () => {
        let conditionData: unknown = triggerData;

        if (actualRule.conditionConfig) {
          const parsedCond = parseConditionConfig(actualRule.conditionConfig, {
            ruleId: actualRule.id,
            ruleName: actualRule.name,
            orgId: actualRule.orgId,
          });
          if (!parsedCond.success) {
            log.warn({ msg: 'Rule skipped: invalid conditionConfig', ...parsedCond.failure });
            await this.executionsService.complete(execution.id, 'skipped', {
              conditionResult: false,
              conditionData: { skipped: true, reason: SKIP_REASONS.INVALID_CONDITION_CONFIG },
            });
            return;
          }

          if (actualRule.triggerType !== 'webhook') {
            const { provider, check, repo, channel } = parsedCond.data;
            if (this.integrationBridge) {
              try {
                conditionData = await this.integrationBridge.fetchData(actualRule.orgId, provider, check, { repo, channel });
                outerConditionData = conditionData;
              } catch (err) {
                if (err instanceof ProviderCheckUnavailableError) {
                  log.warn({ check, provider, ruleId: actualRule.id }, 'Skipping unavailable check in rule evaluation');
                  await this.executionsService.complete(execution.id, 'skipped', {
                    conditionResult: false,
                    conditionData: { skipped: true, reason: 'Check not yet available' },
                  });
                  return;
                }
                throw err;
              }
            }
          }

          const condResult = this.conditionService.evaluate(
            parsedCond.data,
            conditionData,
          );
          if (!condResult.passed) {
            await this.executionsService.complete(execution.id, 'skipped', {
              conditionResult: false,
              conditionData: conditionData,
            });
            if (actualRule.mode === RULE_MODES.SHADOW) {
              const db = getDb();
              await db.update(rules)
                .set({ shadowEvaluationCount: sql`shadow_evaluation_count + 1` })
                .where(eq(rules.id, actualRule.id));
            }
            return;
          }

          const inGracePeriod = await this.checkOpenPrsGracePeriod(actualRule);
          if (inGracePeriod) {
            const gracePeriodExpiresAt = new Date(Date.now() + ExecutorService.GRACE_PERIOD_MS);
            await this.executionsService.complete(execution.id, 'skipped', {
              conditionResult: true,
              conditionData,
              actionResult: {
                gracePeriod: true,
                reason: 'First trigger after system update — 24h delay to prevent alert fatigue',
                gracePeriodExpiresAt: gracePeriodExpiresAt.toISOString(),
              },
            });
            void this.notificationsService.notify({
              orgId: actualRule.orgId,
              category: 'rule_alerts',
              title: `Rule "${actualRule.name}" delayed (first run after fix)`,
              body: `We fixed a bug that was preventing open PR count rules from working correctly. Your rule now detects ${conditionData} open PRs. To prevent alert fatigue, the first action is delayed until ${gracePeriodExpiresAt.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}. The rule will trigger normally on the next evaluation after that.`,
              actionUrl: `/rules/${actualRule.id}`,
              resourceType: 'rule',
              resourceId: actualRule.id,
              severity: 'warning',
              recipients: await this.recipientResolver.resolve(actualRule.orgId, 'rule_alerts', { ruleCreatorId: actualRule.createdBy ?? undefined }),
            }).catch((err) => log.error({ err, ruleId: actualRule.id }, 'Failed to send grace period notification'));
            return;
          }
        }

        const actionParseResult = parseActionConfig(actualRule.actionConfig, {
          ruleId: actualRule.id,
          ruleName: actualRule.name,
          orgId: actualRule.orgId,
        });
        if (!actionParseResult.success) {
          log.warn({ msg: 'Rule skipped: invalid actionConfig', ...actionParseResult.failure });
          await this.executionsService.complete(execution.id, 'skipped', {
            conditionResult: true,
            conditionData,
            actionResult: { skipped: true, reason: SKIP_REASONS.INVALID_ACTION_CONFIG },
          });
          return;
        }

        if (actualRule.mode === RULE_MODES.SHADOW) {
          await this.executionsService.complete(execution.id, 'success', {
            conditionResult: true,
            conditionData: conditionData,
            actionResult: {
              shadow: true,
              wouldExecute: { provider: actionParseResult.data.provider, method: actionParseResult.data.method },
            },
          });

          const db = getDb();
          await db.update(rules)
            .set({
              shadowSuccessCount: sql`shadow_success_count + 1`,
              shadowEvaluationCount: sql`shadow_evaluation_count + 1`,
            })
            .where(eq(rules.id, actualRule.id));

          return;
        }

        const { provider: actionProvider, method: actionMethod, params: actionParams, repo: actionRepo } = actionParseResult.data;

        const { result: conditionResult, meta: conditionMeta } = unwrapConditionData(conditionData);
        const templateContext: TemplateContext = {
          condition: { result: conditionResult, ...(conditionMeta?.pr && { pr: conditionMeta.pr }) },
          trigger: { data: triggerData },
          org: org ? { owner: { email: org.owner.email } } : undefined,
          rule: { name: actualRule.name },
          now: new Date().toISOString(),
        };

        const { resolved: resolvedParams, unresolvedVars } = this.actionService.resolveTemplates(actionParams, templateContext);
        if (unresolvedVars.length > 0) {
          log.warn({ ruleId: actualRule.id, unresolvedVars }, 'Template variables could not be resolved');
        }

        let actionResult: ActionResult;
        if (this.integrationBridge) {
          actionResult = await this.integrationBridge.executeAction(
            actualRule.orgId,
            actionProvider,
            actionMethod,
            resolvedParams,
            { repo: actionRepo },
          );
        } else {
          throw new Error(
            `Integration bridge not configured — cannot execute ${actionProvider}.${actionMethod} for rule "${actualRule.name}". ` +
            `Ensure IntegrationsModule is imported in EngineModule.`
          );
        }

        const actionResultToStore = unresolvedVars.length > 0
          ? { ...(typeof actionResult === 'object' && actionResult != null ? actionResult : { result: actionResult }), _unresolvedVars: unresolvedVars }
          : actionResult;

        outerActionResult = actionResultToStore as unknown as Record<string, unknown>;
        await this.executionsService.complete(execution.id, 'success', {
          conditionResult: true,
          conditionData: conditionData,
          actionResult: actionResultToStore,
        });
      }, { timeoutMs: 30_000 });
    } catch (error) {
      if (error instanceof TimeoutError) {
        await this.executionsService.complete(execution.id, 'timeout', {
          error: error.message,
        });
      } else {
        await this.executionsService.complete(execution.id, 'failure', {
          error: String(error),
        });
      }
      return;
    }

    try {
      this.eventEmitter.emit('rule.execution.completed', {
        ruleId: actualRule.id,
        orgId: actualRule.orgId,
        packId: actualRule.packId ?? null,
        mode: actualRule.mode,
        triggerData,
        conditionData: outerConditionData,
        conditionConfig: actualRule.conditionConfig,
        actionResult: outerActionResult,
      });
    } catch (emitErr) {
      log.warn({ err: emitErr, ruleId: actualRule.id }, 'Event emission failed');
    }
  }

  private async checkOpenPrsGracePeriod(rule: StoredRule): Promise<boolean> {
    const condResult = parseConditionConfig(rule.conditionConfig, { ruleId: rule.id });
    if (!condResult.success || condResult.data.check !== 'repo.open_prs') return false;

    if (rule.createdAt && new Date(rule.createdAt) >= ExecutorService.OPEN_PRS_FIX_DEPLOYED_AT) {
      return false;
    }

    const isFirstTrigger = !(await this.suppressionService.isSuppressed(
      rule.orgId,
      'grace:open-prs-fix',
      rule.id,
      ExecutorService.SUPPRESSION_TTL_MS,
    )).suppressed;

    return isFirstTrigger;
  }

  private readonly orgPlanCache = new BoundedMap<string, { plan: PlanType; fetchedAt: number }>({
    maxSize: 1000,
    ttlMs: 30_000,
    mode: 'count',
    name: CACHE_NAMES.EXECUTOR_ORG_PLAN,
  });

  @OnEvent('org.plan-changed')
  handlePlanChanged(payload: { orgId: string }): void {
    this.orgPlanCache.delete(payload.orgId);
  }

  private async getOrgPlanCached(orgId: string): Promise<PlanType | null> {
    const cached = this.orgPlanCache.get(orgId);
    if (cached) {
      return cached.plan;
    }

    const db = getDb();
    const [org] = await db
      .select({ plan: organizations.plan })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    if (!org) return null;

    const plan = (org.plan ?? 'free') as PlanType;
    this.orgPlanCache.set(orgId, { plan, fetchedAt: Date.now() });
    return plan;
  }

  private async checkRulePlanCompliance(
    rule: { id: string; orgId: string; mode: string; name: string },
  ): Promise<boolean> {
    const db = getDb();
    const plan = await this.getOrgPlanCached(rule.orgId);
    if (!plan) return false;

    const maxRules = PLAN_LIMITS[plan].maxRules;
    if (maxRules === -1) return true;

    return db.transaction(async (tx) => {
      const activeRuleRows = await tx.execute(
        sql`SELECT id, created_by FROM ${rules}
            WHERE ${rules.orgId} = ${rule.orgId}
            AND ${rules.mode} != ${RULE_MODES.DISABLED}
            ORDER BY ${rules.createdAt} ASC
            FOR UPDATE`
      );

      const rows = (activeRuleRows as unknown as { rows: Array<{ id: string; created_by: string | null }> }).rows;
      const activeCount = rows.length;
      if (activeCount <= maxRules) return true;

      const allowedIds = new Set(
        rows.slice(0, maxRules).map((r) => r.id),
      );

      const isAllowed = allowedIds.has(rule.id);

      if (!isAllowed) {
        const ruleRow = rows.find((r) => r.id === rule.id);

        await tx
          .update(rules)
          .set({
            previousMode: rule.mode,
            mode: RULE_MODES.DISABLED,
            enabled: false,
            disabledByDowngrade: true,
            updatedAt: new Date(),
          })
          .where(eq(rules.id, rule.id));

        log.warn(
          { ruleId: rule.id, orgId: rule.orgId, plan, activeCount, maxRules },
          'Rule exceeded plan limit at execution time — auto-disabled (atomic)',
        );

        const createdBy = ruleRow?.created_by ?? null;
        setImmediate(() => {
          void this.notificationsService.notify({
            orgId: rule.orgId,
            category: 'billing',
            title: `Rule paused: ${rule.name}`,
            body: `Your ${plan} plan allows ${maxRules} active rules. You currently have ${activeCount}. This rule was paused automatically — re-enable it by upgrading or disabling another rule.`,
            actionUrl: `/rules/${rule.id}`,
            resourceType: 'rule',
            resourceId: rule.id,
            severity: 'warning',
            recipients: createdBy
              ? [{ userId: createdBy, email: '', role: 'author' }]
              : [],
            metadata: {
              enforcedAt: new Date().toISOString(),
              activeCount,
              planLimit: maxRules,
              plan,
              disabledBySystem: true,
            },
          }).catch((err) => log.error({ err }, 'Failed to notify rule author of plan-limit disable'));
        });
      }

      return isAllowed;
    });
  }

  private async checkExecutionLimit(orgId: string): Promise<boolean> {
    const plan = await this.getOrgPlanCached(orgId);
    if (!plan) return false;

    const limit = PLAN_LIMITS[plan].maxExecutionsPerDay;
    if (limit === -1) return true;

    const todayCount = await this.executionsService.countToday(orgId);
    if (todayCount >= limit) {
      try {
        await this.notificationsService.notify({
          orgId,
          category: 'billing',
          title: 'Daily execution limit reached',
          body: `${todayCount}/${limit} executions used today. Rules will resume tomorrow.`,
          actionUrl: '/settings?tab=billing',
          resourceType: 'billing',
          resourceId: `exec-limit-${new Date().toISOString().slice(0, 10)}`,
          severity: 'warning',
          recipients: await this.recipientResolver.resolve(orgId, 'billing'),
          suppressionKey: `exec-limit:${orgId}:${new Date().toISOString().slice(0, 10)}`,
          suppressionWindowMs: TIME_MS.ONE_DAY,
        });
      } catch (err) {
        log.error(
          { err, orgId, todayCount, limit },
          'Failed to send execution limit notification',
        );
        void this.failedOperationsService.record({
          orgId,
          category: FAILED_OP_CATEGORIES.EXECUTION_NOTIFICATION,
          operation: FAILED_OP_OPERATIONS.LIMIT_REACHED,
          severity: 'warning',
          title: 'Execution limit notification failed',
          detail: `Failed to notify about daily execution limit (${todayCount}/${limit}).`,
          context: { todayCount, limit },
          retryable: 'yes',
        });
      }
      return false;
    }
    return true;
  }
}
