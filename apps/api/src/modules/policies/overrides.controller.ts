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
import { OverridesService } from './overrides.service';

@Controller('api')
@UseGuards(JwtGuard, OrgGuard)
export class OverridesController {
  constructor(private readonly overridesService: OverridesService) {}

  @Post('policies/:policyId/override')
  async requestOverride(
    @Req() req: AuthenticatedRequest,
    @Param('policyId') policyId: string,
    @Body() body: { evaluationId: string; repo: string; prNumber: number; sha: string; reason: string },
  ) {
    return this.overridesService.requestOverride({
      orgId: req.user.orgId,
      policyId,
      evaluationId: body.evaluationId,
      repo: body.repo,
      prNumber: body.prNumber,
      sha: body.sha,
      requestedBy: req.user.userId,
      requestReason: body.reason,
    });
  }

  @Post('overrides/:id/approve')
  async approve(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: { reason?: string },
  ) {
    return this.overridesService.approve(id, req.user.userId, body.reason);
  }

  @Post('overrides/:id/deny')
  async deny(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: { reason?: string },
  ) {
    return this.overridesService.deny(id, req.user.userId, body.reason);
  }

  @Get('policies/:policyId/overrides')
  async listByPolicy(@Param('policyId') policyId: string) {
    return this.overridesService.listByPolicy(policyId);
  }
}
