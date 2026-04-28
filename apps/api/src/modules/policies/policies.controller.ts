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
  HttpCode,
} from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Audit } from '../../common/interceptors/audit.interceptor';
import { PoliciesService } from './policies.service';
import { POLICY_TEMPLATES } from '@tinyops/shared';

@Controller('api/policies')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class PoliciesController {
  constructor(private readonly policiesService: PoliciesService) {}

  @Get('templates')
  getTemplates() {
    return POLICY_TEMPLATES;
  }

  @Post()
  @Audit({ action: 'policy.created', resourceType: 'policy' })
  async create(@Req() req: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    return this.policiesService.create(req.user.orgId, {
      name: body.name as string,
      description: body.description as string | undefined,
      type: body.type as string,
      enforcementLevel: body.enforcementLevel as string | undefined,
      conditions: body.conditions,
      repos: body.repos as string[] | undefined,
      message: body.message as string | undefined,
      templateId: body.templateId as string | undefined,
    });
  }

  @Get()
  async findAll(@Req() req: AuthenticatedRequest) {
    return this.policiesService.findAll(req.user.orgId);
  }

  @Get(':id')
  async findById(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.policiesService.findById(id, req.user.orgId);
  }

  @Put(':id')
  @Audit({ action: 'policy.edited', resourceType: 'policy' })
  async update(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    await this.policiesService.findById(id, req.user.orgId);
    return this.policiesService.update(id, {
      name: body.name as string | undefined,
      description: body.description as string | undefined,
      enforcementLevel: body.enforcementLevel as string | undefined,
      conditions: body.conditions,
      repos: body.repos as string[] | undefined,
      message: body.message as string | undefined,
    });
  }

  @Delete(':id')
  @Roles('owner', 'admin')
  @Audit({ action: 'policy.deleted', resourceType: 'policy' })
  @HttpCode(204)
  async delete(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    await this.policiesService.findById(id, req.user.orgId);
    await this.policiesService.delete(id);
  }

  @Post(':id/activate')
  @Audit({ action: 'policy.activated', resourceType: 'policy' })
  async activate(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    await this.policiesService.findById(id, req.user.orgId);
    return this.policiesService.activate(id);
  }

  @Post(':id/deactivate')
  @Audit({ action: 'policy.deactivated', resourceType: 'policy' })
  async deactivate(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    await this.policiesService.findById(id, req.user.orgId);
    return this.policiesService.deactivate(id);
  }

  @Post(':id/promote')
  async promote(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    await this.policiesService.findById(id, req.user.orgId);
    return this.policiesService.promote(id);
  }

  @Get(':id/evaluations')
  async getEvaluations(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    await this.policiesService.findById(id, req.user.orgId);
    const clampedPageSize = Math.min(parseInt(pageSize ?? '20', 10) || 20, 100);
    return this.policiesService.getEvaluations(
      id,
      req.user.orgId,
      page ? parseInt(page, 10) : 1,
      clampedPageSize,
    );
  }

  @Post('pause-all')
  async pauseAll(@Req() req: AuthenticatedRequest) {
    await this.policiesService.pauseAll(req.user.orgId);
    return { paused: true };
  }

  @Post('resume-all')
  async resumeAll(@Req() req: AuthenticatedRequest) {
    await this.policiesService.resumeAll(req.user.orgId);
    return { resumed: true };
  }
}
