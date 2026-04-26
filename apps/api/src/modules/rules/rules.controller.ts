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
} from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RulesService } from './rules.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { ConditionService } from '../engine/condition.service';
import { ActionService } from '../engine/action.service';
import type { PlanType, ConditionConfig } from '@tinyops/shared';

@Controller('api/rules')
@UseGuards(JwtGuard, OrgGuard)
export class RulesController {
  constructor(
    private readonly rulesService: RulesService,
    private readonly organizationsService: OrganizationsService,
    private readonly integrationsService: IntegrationsService,
    private readonly conditionService: ConditionService,
    private readonly actionService: ActionService,
  ) {}

  @Post()
  async create(@Req() req: AuthenticatedRequest, @Body() body: { yaml: string }) {
    const org = await this.organizationsService.findById(req.user.orgId);
    return this.rulesService.create(req.user.orgId, body.yaml, (org?.plan ?? 'free') as PlanType);
  }

  @Get()
  async list(
    @Req() req: AuthenticatedRequest,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.rulesService.findByOrg(
      req.user.orgId,
      page ? parseInt(page, 10) : undefined,
      pageSize ? parseInt(pageSize, 10) : undefined,
    );
  }

  @Get(':id')
  async findOne(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.rulesService.findByIdAndOrg(id, req.user.orgId);
  }

  @Put(':id')
  async update(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: { yaml: string },
  ) {
    const org = await this.organizationsService.findById(req.user.orgId);
    return this.rulesService.update(id, req.user.orgId, body.yaml, (org?.plan ?? 'free') as PlanType);
  }

  @Delete(':id')
  async delete(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    await this.rulesService.delete(id, req.user.orgId);
    return { success: true };
  }

  @Post(':id/toggle')
  async toggle(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.rulesService.toggle(id, req.user.orgId);
  }

  @Post(':id/test')
  async test(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
    if (!rule) return { message: 'Rule not found' };

    const org = await this.organizationsService.findWithOwner(req.user.orgId);
    const conditionConfig = rule.conditionConfig as Record<string, unknown> | null;
    const actionConfig = rule.actionConfig as { provider: string; method: string; params: Record<string, unknown> };
    const steps: { label: string; status: 'success' | 'fail' | 'skip' | 'info'; detail?: string }[] = [];

    try {
      let conditionData: unknown = null;
      if (conditionConfig) {
        const provider = conditionConfig.provider as string;
        const check = conditionConfig.check as string;
        const repo = conditionConfig.repo as string | undefined;
        steps.push({ label: `Fetching ${provider}.${check}`, status: 'info' });
        try {
          conditionData = await this.integrationsService.fetchData(req.user.orgId, provider, check, { repo });
          steps.push({ label: `Got value: ${JSON.stringify(conditionData)}`, status: 'success' });
        } catch (e) {
          steps.push({ label: `Failed to fetch data`, status: 'fail', detail: (e as Error).message });
          return { message: 'Test failed at condition check', steps, success: false };
        }

        const result = this.conditionService.evaluate(conditionConfig as unknown as ConditionConfig, conditionData);
        if (result.passed) {
          steps.push({ label: `Condition passed`, status: 'success', detail: `${conditionConfig.check} ${conditionConfig.operator} ${conditionConfig.value ?? ''} → true` });
        } else {
          steps.push({ label: `Condition failed — action skipped`, status: 'skip', detail: `Actual value: ${JSON.stringify(result.actualValue)}` });
          return { message: 'Condition did not pass', steps, success: false };
        }
      } else {
        steps.push({ label: 'No condition configured', status: 'info' });
      }

      const templateContext = {
        condition: { result: conditionData },
        trigger: { data: {} },
        org: org ? { owner: { email: org.owner.email } } : undefined,
        rule: { name: rule.name },
        now: new Date().toISOString(),
      };
      const resolvedParams = this.actionService.resolveTemplates(
        actionConfig.params,
        templateContext,
      );
      steps.push({ label: `Calling ${actionConfig.provider}.${actionConfig.method}`, status: 'info' });

      const actionRepo = (actionConfig as { repo?: string }).repo;
      const actionResult = await this.integrationsService.executeAction(
        req.user.orgId,
        actionConfig.provider,
        actionConfig.method,
        resolvedParams,
        { repo: actionRepo },
      );

      const resultData = actionResult as { success?: boolean; data?: unknown };
      if (resultData.success) {
        steps.push({ label: 'Action completed successfully', status: 'success', detail: this.summarizeAction(actionConfig.provider, actionConfig.method, resultData.data) });
      } else {
        steps.push({ label: 'Action failed', status: 'fail', detail: (actionResult as { error?: string }).error });
      }

      return { message: resultData.success ? 'Test passed' : 'Action failed', steps, success: resultData.success };
    } catch (e) {
      steps.push({ label: 'Unexpected error', status: 'fail' as const, detail: (e as Error).message });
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
}
