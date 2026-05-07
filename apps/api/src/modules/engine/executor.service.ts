import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ConditionService } from './condition.service';
import { ActionService, type TemplateContext } from './action.service';
import { ExecutionGuardService, TimeoutError } from './execution-guard.service';
import { ScheduleGuardService } from './schedule-guard.service';
import { ExecutionsService } from '../executions/executions.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RecipientResolver } from '../notifications/recipient-resolver';
import { FailedOperationsService } from '../system/failed-operations.service';
import type { ActionResult, ScheduleGuard, IntegrationBridge } from '@tinyops/shared';
import { PLAN_LIMITS, type PlanType, FAILED_OP_CATEGORIES, FAILED_OP_OPERATIONS } from '@tinyops/shared';
import { getDb, rules } from '@tinyops/db';
import { eq, sql } from 'drizzle-orm';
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
}

@Injectable()
export class ExecutorService {
  private integrationBridge: IntegrationBridge | null = null;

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
    if (!actualRule || actualRule.mode === 'disabled') return;

    const limitAllowed = await this.checkExecutionLimit(actualRule.orgId);
    if (!limitAllowed) {
      log.debug({ orgId: actualRule.orgId, ruleId: actualRule.id }, 'Execution skipped — daily limit reached');
      return;
    }

    const execution = await this.executionsService.create({
      orgId: actualRule.orgId,
      ruleId: actualRule.id,
      triggerData,
      mode: actualRule.mode === 'shadow' ? 'shadow' : 'live',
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

    try {
      await this.executionGuardService.execute(async () => {
        let conditionData: unknown = triggerData;

        if (actualRule.conditionConfig && actualRule.triggerType !== 'webhook') {
          const provider = (actualRule.conditionConfig as { provider: string }).provider;
          const check = (actualRule.conditionConfig as { check: string }).check;
          const repo = (actualRule.conditionConfig as { repo?: string }).repo;
          const channel = (actualRule.conditionConfig as { channel?: string }).channel;
          if (this.integrationBridge) {
            try {
              conditionData = await this.integrationBridge.fetchData(actualRule.orgId, provider, check, { repo, channel });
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

        if (actualRule.conditionConfig) {
          const condResult = this.conditionService.evaluate(
            actualRule.conditionConfig as unknown as Parameters<ConditionService['evaluate']>[0],
            conditionData,
          );
          if (!condResult.passed) {
            await this.executionsService.complete(execution.id, 'skipped', {
              conditionResult: false,
              conditionData: conditionData,
            });
            if (actualRule.mode === 'shadow') {
              const db = getDb();
              await db.update(rules)
                .set({ shadowEvaluationCount: sql`shadow_evaluation_count + 1` })
                .where(eq(rules.id, actualRule.id));
            }
            return;
          }
        }

        if (actualRule.mode === 'shadow') {
          const shadowProvider = (actualRule.actionConfig as { provider: string }).provider;
          const shadowMethod = (actualRule.actionConfig as { method: string }).method;

          await this.executionsService.complete(execution.id, 'success', {
            conditionResult: true,
            conditionData: conditionData,
            actionResult: {
              shadow: true,
              wouldExecute: { provider: shadowProvider, method: shadowMethod },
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

        const actionProvider = (actualRule.actionConfig as { provider: string }).provider;
        const actionMethod = (actualRule.actionConfig as { method: string }).method;
        const actionParams = (actualRule.actionConfig as { params: Record<string, unknown> }).params;
        const actionRepo = (actualRule.actionConfig as { repo?: string }).repo;

        const templateContext: TemplateContext = {
          condition: { result: conditionData },
          trigger: { data: triggerData },
          org: org ? { owner: { email: org.owner.email } } : undefined,
          rule: { name: actualRule.name },
          now: new Date().toISOString(),
        };

        const resolvedParams = this.actionService.resolveTemplates(actionParams, templateContext);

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

        await this.executionsService.complete(execution.id, 'success', {
          conditionResult: true,
          conditionData: conditionData,
          actionResult,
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
      });
    } catch (emitErr) {
      log.warn({ err: emitErr, ruleId: actualRule.id }, 'Event emission failed');
    }
  }

  private async checkExecutionLimit(orgId: string): Promise<boolean> {
    const org = await this.organizationsService.findById(orgId);
    if (!org) return false;

    const plan = (org.plan ?? 'free') as PlanType;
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
          suppressionWindowMs: 24 * 60 * 60 * 1000,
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
