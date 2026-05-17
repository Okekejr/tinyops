import { Injectable, HttpStatus } from '@nestjs/common';
import { getDb, rules } from '@tinyops/db';
import { eq, and, desc } from 'drizzle-orm';
import {
  PACK_REGISTRY,
  type PlanType,
  type PackDefinition,
  PR_HEALTH_PACK_ID,
  PR_HEALTH_RULES,
  COST_GUARD_PACK_ID,
  COST_GUARD_RULES,
  DEPLOY_SAFETY_PACK_ID,
  DEPLOY_SAFETY_RULES,
} from '@tinyops/shared';
import { RulesService } from '../rules/rules.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { AppException } from '../../common/app-exception';

export interface PackStatus {
  packId: string;
  activated: boolean;
  ruleCount: number;
  missingOptionalRules: string[];
}

export interface PackListItem extends PackDefinition {
  activated: boolean;
  activeRuleCount: number;
  missingOptionalRules: string[];
}

@Injectable()
export class PacksService {
  constructor(
    private readonly rulesService: RulesService,
    private readonly integrationsService: IntegrationsService,
  ) {}

  async listPacks(orgId: string): Promise<PackListItem[]> {
    const db = getDb();
    const allPackRules = await db
      .select({ packId: rules.packId, id: rules.id })
      .from(rules)
      .where(eq(rules.orgId, orgId));

    const rulesByPack = new Map<string, number>();
    for (const r of allPackRules) {
      if (r.packId) {
        rulesByPack.set(r.packId, (rulesByPack.get(r.packId) ?? 0) + 1);
      }
    }

    const connectedIntegrations = await this.getConnectedProviders(orgId);

    return Object.values(PACK_REGISTRY).map((pack) => {
      const activeCount = rulesByPack.get(pack.id) ?? 0;
      const missingOptional = pack.optionalIntegrations.filter(
        (i) => !connectedIntegrations.has(i),
      );
      return {
        ...pack,
        activated: activeCount > 0,
        activeRuleCount: activeCount,
        missingOptionalRules: missingOptional,
      };
    });
  }

  async getPackStatus(orgId: string, packId: string): Promise<PackStatus> {
    this.assertPackExists(packId);
    const db = getDb();
    const packRules = await db
      .select()
      .from(rules)
      .where(and(eq(rules.orgId, orgId), eq(rules.packId, packId)));

    const pack = PACK_REGISTRY[packId];
    const connectedIntegrations = await this.getConnectedProviders(orgId);
    const missingOptional = pack.optionalIntegrations.filter(
      (i) => !connectedIntegrations.has(i),
    );

    return {
      packId,
      activated: packRules.length > 0,
      ruleCount: packRules.length,
      missingOptionalRules: missingOptional,
    };
  }

  async activatePack(
    orgId: string,
    packId: string,
    config: Record<string, unknown>,
    orgPlan: PlanType,
  ) {
    this.assertPackExists(packId);
    const connectedIntegrations = await this.getConnectedProviders(orgId);
    const yamlStrings = this.generatePackYaml(packId, config, connectedIntegrations);

    if (yamlStrings.length === 0) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'No rules could be created — required integrations are not connected', status: HttpStatus.BAD_REQUEST });
    }

    return this.rulesService.activatePack(orgId, packId, yamlStrings, orgPlan);
  }

  async deactivatePack(orgId: string, packId: string) {
    this.assertPackExists(packId);
    return this.rulesService.deactivatePack(orgId, packId);
  }

  async getPackRules(orgId: string, packId: string) {
    this.assertPackExists(packId);
    const db = getDb();
    return db
      .select()
      .from(rules)
      .where(and(eq(rules.orgId, orgId), eq(rules.packId, packId)))
      .orderBy(desc(rules.createdAt))
      .limit(100);
  }

  private generatePackYaml(
    packId: string,
    config: Record<string, unknown>,
    connectedIntegrations: Set<string>,
  ): string[] {
    const yamlStrings: string[] = [];

    if (packId === PR_HEALTH_PACK_ID) {
      const repo = config.repo as string;
      const packRules = PR_HEALTH_RULES;
      for (const rule of Object.values(packRules)) {
        if (rule.status === 'live') {
          yamlStrings.push(rule.yaml(repo));
        }
      }
    } else if (packId === COST_GUARD_PACK_ID) {
      const packRules = COST_GUARD_RULES;
      if (
        packRules.vercelBudgetAlert.status === 'live' &&
        connectedIntegrations.has('vercel') &&
        connectedIntegrations.has('slack')
      ) {
        yamlStrings.push(
          packRules.vercelBudgetAlert.yaml({
            threshold: (config.threshold as number) ?? 50,
            channel: (config.channel as string) ?? '#alerts',
          }),
        );
      }
      if (
        packRules.supabaseRowLimit.status === 'live' &&
        connectedIntegrations.has('supabase')
      ) {
        yamlStrings.push(
          packRules.supabaseRowLimit.yaml({
            threshold: (config.supabaseThreshold as number) ?? 10000,
            tableName: (config.tableName as string) ?? 'users',
          }),
        );
      }
    } else if (packId === DEPLOY_SAFETY_PACK_ID) {
      const packRules = DEPLOY_SAFETY_RULES;
      if (
        packRules.deployNotification.status === 'live' &&
        connectedIntegrations.has('github') &&
        connectedIntegrations.has('slack')
      ) {
        yamlStrings.push(
          packRules.deployNotification.yaml({
            repo: config.repo as string,
            channel: (config.channel as string) ?? '#deploys',
          }),
        );
      }
      if (config.healthUrl && connectedIntegrations.has('slack')) {
        const healthYaml = packRules.postDeployHealthCheck.yaml({
          repo: config.repo as string,
          channel: (config.channel as string) ?? '#deploys',
          healthUrl: config.healthUrl as string,
          delayMinutes: (config.delayMinutes as number) ?? 5,
          deployBranch: (config.deployBranch as string) ?? 'main',
        });
        if (healthYaml) yamlStrings.push(healthYaml);
      }
    }

    return yamlStrings;
  }

  private async getConnectedProviders(orgId: string): Promise<Set<string>> {
    const integrations = await this.integrationsService.listByOrg(orgId);
    return new Set(
      integrations
        .filter((i) => i.status === 'active')
        .map((i) => i.provider),
    );
  }

  private assertPackExists(packId: string): void {
    if (!PACK_REGISTRY[packId]) {
      throw new AppException({ code: 'NOT_FOUND', message: `Pack '${packId}' not found`, status: HttpStatus.NOT_FOUND, recoverable: false });
    }
  }
}
