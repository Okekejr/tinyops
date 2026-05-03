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
import type { DeploySafetyConfig } from '../packs/pack-settings.service';

@Controller('api/deploy-safety')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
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
  @Roles('owner', 'admin')
  async updateConfig(
    @Req() req: AuthenticatedRequest,
    @Body() body: DeploySafetyConfig,
  ) {
    await this.deploySafetyService.updatePackConfig(req.user.orgId, body);
    return { success: true };
  }

  @Post('test-health')
  @Roles('owner', 'admin')
  async testHealth(@Req() _req: AuthenticatedRequest, @Body() body: { url: string }) {
    if (!body.url) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'URL is required',
        status: HttpStatus.BAD_REQUEST,
      });
    }
    return this.deploySafetyService.testHealthEndpoint(body.url);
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
        return { ciStatus: 'unknown' as const, lastRunAt: null, workflowName: null, errorType: 'no_data' as const };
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
      return { ciStatus: 'unknown' as const, lastRunAt: null, workflowName: null, error: 'Unable to fetch CI status', errorType: 'fetch_failed' as const };
    }
  }

  @Get('deploy-status')
  async getDeployStatus(@Req() req: AuthenticatedRequest) {
    try {
      const data = await this.integrationsService.fetchData(
        req.user.orgId,
        'vercel',
        'deployment.latest',
      ) as Record<string, unknown> | null;

      return {
        latestDeploy: data ?? null,
        vercelConnected: true,
      };
    } catch {
      return { latestDeploy: null, vercelConnected: false, error: 'Unable to fetch deploy status', errorType: 'fetch_failed' as const };
    }
  }

  @Post('rollback')
  @Roles('owner', 'admin')
  async triggerRollback(
    @Req() req: AuthenticatedRequest,
    @Body() body: { project: string },
  ) {
    if (!body.project || !/^[a-z0-9][a-z0-9-]{0,98}[a-z0-9]$/i.test(body.project)) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Invalid project name. Use alphanumeric characters and hyphens only.',
        status: HttpStatus.BAD_REQUEST,
      });
    }
    return this.deploySafetyService.triggerRollback(req.user.orgId, body.project, req.user.userId);
  }
}
