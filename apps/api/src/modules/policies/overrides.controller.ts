import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  UseGuards,
  Req,
} from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Audit } from '../../common/interceptors/audit.interceptor';
import { OverridesService } from './overrides.service';
import { validate } from '../../common/validate';
import { overrideRequestSchema, overrideDecisionSchema } from '@tinyops/shared';

@Controller('api')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class OverridesController {
  constructor(private readonly overridesService: OverridesService) {}

  @Post('policies/:policyId/override')
  async requestOverride(
    @Req() req: AuthenticatedRequest,
    @Param('policyId') policyId: string,
    @Body() body: Record<string, unknown>,
  ) {
    const validated = validate(overrideRequestSchema, body);
    return this.overridesService.requestOverride({
      orgId: req.user.orgId,
      policyId,
      evaluationId: validated.evaluationId,
      repo: validated.repo,
      prNumber: validated.prNumber,
      sha: validated.sha,
      requestedBy: req.user.userId,
      requestReason: validated.reason,
    });
  }

  @Post('overrides/:id/approve')
  @Roles('owner', 'admin')
  @Audit({ action: 'override.approved', resourceType: 'policy' })
  async approve(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const { reason } = validate(overrideDecisionSchema, body);
    return this.overridesService.approve(id, req.user.orgId, req.user.userId, reason);
  }

  @Post('overrides/:id/deny')
  @Roles('owner', 'admin')
  @Audit({ action: 'override.denied', resourceType: 'policy' })
  async deny(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const { reason } = validate(overrideDecisionSchema, body);
    return this.overridesService.deny(id, req.user.orgId, req.user.userId, reason);
  }

  @Get('policies/:policyId/overrides')
  async listByPolicy(
    @Req() req: AuthenticatedRequest,
    @Param('policyId') policyId: string,
  ) {
    return this.overridesService.listByPolicy(policyId, req.user.orgId);
  }
}
