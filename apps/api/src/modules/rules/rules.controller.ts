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
    const steps: string[] = [];

    try {
      let conditionData: unknown = null;
      if (conditionConfig) {
        const provider = conditionConfig.provider as string;
        const check = conditionConfig.check as string;
        try {
          conditionData = await this.integrationsService.fetchData(req.user.orgId, provider, check);
          steps.push(`Fetched ${provider}.${check} = ${JSON.stringify(conditionData)}`);
        } catch (e) {
          steps.push(`Failed to fetch ${provider}.${check}: ${(e as Error).message}`);
          return { message: 'Test failed at condition check', steps, error: (e as Error).message };
        }

        const result = this.conditionService.evaluate(conditionConfig as unknown as ConditionConfig, conditionData);
        steps.push(`Condition ${result.passed ? 'PASSED' : 'FAILED'} (value: ${JSON.stringify(result.actualValue)})`);
        if (!result.passed) {
          return { message: 'Condition did not pass — action skipped', steps };
        }
      } else {
        steps.push('No condition — proceeding to action');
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
      steps.push(`Resolved action params: ${JSON.stringify(resolvedParams)}`);

      const actionResult = await this.integrationsService.executeAction(
        req.user.orgId,
        actionConfig.provider,
        actionConfig.method,
        resolvedParams,
      );
      steps.push(`Action executed: ${JSON.stringify(actionResult)}`);

      return { message: 'Test completed successfully', steps, actionResult };
    } catch (e) {
      steps.push(`Error: ${(e as Error).message}`);
      return { message: `Test failed: ${(e as Error).message}`, steps };
    }
  }
}
