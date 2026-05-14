import { Controller, Get, Post, Delete, Param, Body, Req, UseGuards } from '@nestjs/common';
import { type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Audit } from '../../common/interceptors/audit.interceptor';
import { ApiKeysService } from './api-keys.service';
import { OrgPlanService } from '../../common/services/org-plan.service';
import { validate } from '../../common/validate';
import { createApiKeySchema } from '@tinyops/shared';

@Controller('api/api-keys')
@UseGuards(OrgGuard, RolesGuard)
export class ApiKeysController {
  constructor(
    private readonly apiKeysService: ApiKeysService,
    private readonly orgPlanService: OrgPlanService,
  ) {}

  @Get()
  @Roles('owner', 'admin')
  async list(@Req() req: AuthenticatedRequest) {
    return this.apiKeysService.listByOrg(req.user.orgId);
  }

  @Post()
  @Roles('owner', 'admin')
  @Audit({ action: 'api-key.created', resourceType: 'api_key' })
  async create(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const input = validate(createApiKeySchema, body);
    const plan = await this.orgPlanService.getPlan(req.user.orgId);
    return this.apiKeysService.create(req.user.orgId, req.user.userId, input, plan);
  }

  @Delete(':id')
  @Roles('owner', 'admin')
  @Audit({ action: 'api-key.revoked', resourceType: 'api_key' })
  async revoke(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.apiKeysService.revoke(id, req.user.orgId);
  }

  @Post(':id/rotate')
  @Roles('owner', 'admin')
  @Audit({ action: 'api-key.rotated', resourceType: 'api_key' })
  async rotate(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.apiKeysService.rotate(id, req.user.orgId);
  }
}
