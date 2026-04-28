import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  UseGuards,
  Req,
  BadRequestException,
} from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { OverridesService } from './overrides.service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA_REGEX = /^[0-9a-f]{40}$/i;

function validateOverrideBody(body: Record<string, unknown>): {
  evaluationId: string; repo: string; prNumber: number; sha: string; reason: string;
} {
  const { evaluationId, repo, prNumber, sha, reason } = body;

  if (typeof evaluationId !== 'string' || !UUID_REGEX.test(evaluationId)) {
    throw new BadRequestException('evaluationId must be a valid UUID');
  }
  if (typeof repo !== 'string' || repo.length === 0 || repo.length > 255) {
    throw new BadRequestException('repo must be a string between 1 and 255 characters');
  }
  if (typeof prNumber !== 'number' || !Number.isInteger(prNumber) || prNumber < 1) {
    throw new BadRequestException('prNumber must be a positive integer');
  }
  if (typeof sha !== 'string' || !SHA_REGEX.test(sha)) {
    throw new BadRequestException('sha must be a 40-character hex string');
  }
  if (typeof reason !== 'string' || reason.trim().length < 10 || reason.length > 500) {
    throw new BadRequestException('reason must be between 10 and 500 characters');
  }

  return { evaluationId, repo, prNumber: prNumber, sha, reason };
}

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
    const validated = validateOverrideBody(body);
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
  async approve(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: { reason?: string },
  ) {
    return this.overridesService.approve(id, req.user.orgId, req.user.userId, body.reason);
  }

  @Post('overrides/:id/deny')
  @Roles('owner', 'admin')
  async deny(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: { reason?: string },
  ) {
    return this.overridesService.deny(id, req.user.orgId, req.user.userId, body.reason);
  }

  @Get('policies/:policyId/overrides')
  async listByPolicy(
    @Req() req: AuthenticatedRequest,
    @Param('policyId') policyId: string,
  ) {
    return this.overridesService.listByPolicy(policyId, req.user.orgId);
  }
}
