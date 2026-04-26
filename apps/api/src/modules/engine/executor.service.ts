import { Injectable } from '@nestjs/common';
import { ConditionService } from './condition.service';
import { ActionService, type TemplateContext } from './action.service';
import { ExecutionGuardService, TimeoutError } from './execution-guard.service';
import { ExecutionsService } from '../executions/executions.service';
import { OrganizationsService } from '../organizations/organizations.service';
import type { ActionResult } from '@tinyops/shared';

export interface StoredRule {
  id: string;
  orgId: string;
  name: string;
  enabled: boolean;
  triggerType: string;
  triggerConfig: Record<string, unknown>;
  conditionConfig: Record<string, unknown> | null;
  actionConfig: Record<string, unknown>;
}

export interface IntegrationBridge {
  fetchData(orgId: string, provider: string, check: string, context?: { repo?: string; channel?: string }): Promise<unknown>;
  executeAction(
    orgId: string,
    provider: string,
    method: string,
    params: Record<string, unknown>,
    context?: { repo?: string },
  ): Promise<ActionResult>;
}

@Injectable()
export class ExecutorService {
  private integrationBridge: IntegrationBridge | null = null;

  constructor(
    private readonly conditionService: ConditionService,
    private readonly actionService: ActionService,
    private readonly executionGuardService: ExecutionGuardService,
    private readonly executionsService: ExecutionsService,
    private readonly organizationsService: OrganizationsService,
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
    if (!actualRule || !actualRule.enabled) return;

    const execution = await this.executionsService.create({
      orgId: actualRule.orgId,
      ruleId: actualRule.id,
      triggerData,
    });

    const org = await this.organizationsService.findWithOwner(actualRule.orgId);

    try {
      await this.executionGuardService.execute(async () => {
        let conditionData: unknown = triggerData;

        if (actualRule.conditionConfig && actualRule.triggerType !== 'webhook') {
          const provider = (actualRule.conditionConfig as { provider: string }).provider;
          const check = (actualRule.conditionConfig as { check: string }).check;
          const repo = (actualRule.conditionConfig as { repo?: string }).repo;
          const channel = (actualRule.conditionConfig as { channel?: string }).channel;
          if (this.integrationBridge) {
            conditionData = await this.integrationBridge.fetchData(actualRule.orgId, provider, check, { repo, channel });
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
            });
            return;
          }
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
          actionResult = await this.actionService.executeAction(
            actionProvider,
            actionMethod,
            resolvedParams,
          );
        }

        await this.executionsService.complete(execution.id, 'success', {
          conditionResult: true,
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
    }
  }
}
