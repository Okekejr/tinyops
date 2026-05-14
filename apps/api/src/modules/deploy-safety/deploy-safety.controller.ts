import {
  Controller,
  Get,
  Put,
  Post,
  Query,
  Body,
  UseGuards,
  Req,
  HttpStatus,
} from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { DeploySafetyService } from './deploy-safety.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { AppException } from '../../common/app-exception';
import { validate } from '../../common/validate';
import { testHealthSchema, deploySafetyConfigSchema, triggerRollbackSchema } from '@tinyops/shared';
import type { DeploySafetyConfig } from '../packs/pack-settings.service';

@Controller('api/deploy-safety')
@UseGuards(JwtGuard, OrgGuard)
export class DeploySafetyController {
  constructor(
    private readonly deploySafetyService: DeploySafetyService,
    private readonly integrationsService: IntegrationsService,
  ) {}

  @Get('config')
  async getConfig(@Req() req: AuthenticatedRequest) {
    return this.deploySafetyService.getPackConfig(req.user.orgId);
  }

  @Put('config')
  @UseGuards(RoleFreshnessGuard, RolesGuard)
  @Roles('owner', 'admin')
  async updateConfig(
    @Req() req: AuthenticatedRequest,
    @Body() body: DeploySafetyConfig,
  ) {
    const config = validate(deploySafetyConfigSchema, body);
    const persisted = await this.deploySafetyService.updatePackConfig(req.user.orgId, config);
    return { success: true, config: persisted };
  }

  @Post('test-health')
  @UseGuards(RoleFreshnessGuard, RolesGuard)
  @Roles('owner', 'admin')
  async testHealth(@Req() _req: AuthenticatedRequest, @Body() body: { url: string }) {
    const { url } = validate(testHealthSchema, body);
    return this.deploySafetyService.testHealthEndpoint(url);
  }

  @Get('ci-status')
  async getCiStatus(
    @Req() req: AuthenticatedRequest,
    @Query('repo') repo?: string,
  ) {
    try {
      const data = await this.integrationsService.fetchData(
        req.user.orgId,
        'github',
        'actions.latest_run',
        { repo },
      ) as { conclusion: string; name: string; createdAt: string; htmlUrl: string } | null;

      if (!data) {
        return { ciStatus: 'unknown', lastRunAt: null, workflowName: null };
      }

      const statusMap: Record<string, string> = {
        success: 'success',
        failure: 'failure',
        cancelled: 'failure',
        timed_out: 'failure',
        action_required: 'pending',
        pending: 'pending',
        in_progress: 'pending',
        queued: 'pending',
        waiting: 'pending',
      };

      return {
        ciStatus: statusMap[data.conclusion] ?? 'unknown',
        lastRunAt: data.createdAt ?? null,
        workflowName: data.name ?? null,
      };
    } catch {
      return { ciStatus: 'unknown', lastRunAt: null, workflowName: null };
    }
  }

  @Get('deploy-status')
  async getDeployStatus(@Req() req: AuthenticatedRequest) {
    try {
      const [data, healthCheck] = await Promise.all([
        this.integrationsService.fetchData(
          req.user.orgId,
          'vercel',
          'deployment.latest',
        ) as Promise<Record<string, unknown> | null>,
        this.deploySafetyService.getHealthCheckStatus(req.user.orgId),
      ]);

      return {
        latestDeploy: data ?? null,
        vercelConnected: true,
        healthCheck,
      };
    } catch {
      return { latestDeploy: null, vercelConnected: false, healthCheck: null };
    }
  }

  @Post('rollback')
  @UseGuards(RoleFreshnessGuard, RolesGuard)
  @Roles('owner', 'admin')
  async triggerRollback(
    @Req() req: AuthenticatedRequest,
    @Body() body: { project: string },
  ) {
    const { project } = validate(triggerRollbackSchema, body);
    return this.deploySafetyService.triggerRollback(req.user.orgId, project, req.user.userId);
  }
}
