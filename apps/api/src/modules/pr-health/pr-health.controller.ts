import { Controller, Get, Post, Put, Param, Body, Query, UseGuards, Req, HttpStatus } from '@nestjs/common';
import { z } from 'zod';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { OrganizationsService } from '../organizations/organizations.service';
import { PrHealthService } from './pr-health.service';
import type { PlanType } from '@tinyops/shared';
import { AppException } from '../../common/app-exception';
import { validate } from '../../common/validate';

const repoSchema = z.object({ newRepo: z.string().min(1).regex(/^[\w.-]+\/[\w.-]+$/) });
const scanSchema = z.object({ repo: z.string().min(1).regex(/^[\w.-]+\/[\w.-]+$/) });
const repoQuerySchema = z.object({ repo: z.string().min(1, 'repo query param is required') });

@Controller('api/pr-health')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class PrHealthController {
  constructor(
    private readonly prHealthService: PrHealthService,
    private readonly organizationsService: OrganizationsService,
  ) {}

  @Post('switch-repo')
  async switchRepo(@Req() req: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    const { newRepo } = validate(repoSchema, body);
    const org = await this.organizationsService.findById(req.user.orgId);
    return await this.prHealthService.startSwitch(req.user.orgId, newRepo, (org?.plan ?? 'free') as PlanType, req.user.userId);
  }

  @Get('switch-status')
  async switchStatus(@Req() req: AuthenticatedRequest) {
    return await this.prHealthService.getSwitchState(req.user.orgId);
  }

  @Get('switch-cooldown')
  async switchCooldown(@Req() req: AuthenticatedRequest) {
    return await this.prHealthService.getCooldownState(req.user.orgId);
  }

  @Post('scan')
  async scan(@Req() req: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    const { repo } = validate(scanSchema, body);
    return await this.prHealthService.startScan(req.user.orgId, repo);
  }

  @Get('scan-status')
  async scanStatus(@Req() req: AuthenticatedRequest) {
    return await this.prHealthService.getScanState(req.user.orgId);
  }

  @Post('activate')
  async activate(@Req() req: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
    const { repo } = validate(z.object({ repo: z.string().min(1, 'repo is required') }), body);
    const org = await this.organizationsService.findById(req.user.orgId);
    return this.prHealthService.activatePack(req.user.orgId, repo, (org?.plan ?? 'free') as PlanType);
  }

  @Post('deactivate')
  async deactivate(@Req() req: AuthenticatedRequest) {
    return this.prHealthService.deactivatePack(req.user.orgId);
  }

  @Get('status')
  async status(@Req() req: AuthenticatedRequest) {
    return this.prHealthService.getPackStatus(req.user.orgId);
  }

  @Get('last-check')
  async lastCheck(@Req() req: AuthenticatedRequest, @Query('repo') repo: string) {
    validate(repoQuerySchema, { repo });
    return this.prHealthService.getLastCheckTime(req.user.orgId, repo);
  }

  @Get('score')
  async score(@Req() req: AuthenticatedRequest, @Query('repo') repo: string) {
    validate(repoQuerySchema, { repo });
    return this.prHealthService.getHealthScore(req.user.orgId, repo);
  }

  @Get('findings')
  async getFindings(@Req() req: AuthenticatedRequest, @Query('repo') repo: string) {
    validate(repoQuerySchema, { repo });
    return this.prHealthService.getActiveFindings(req.user.orgId, repo);
  }

  @Post('findings/:id/snooze')
  async snooze(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    const { days } = validate(z.object({ days: z.number().int().positive().max(90) }), body);
    await this.prHealthService.snoozeFinding(req.user.orgId, id, days);
    return { success: true };
  }

  @Post('findings/:id/dismiss')
  async dismiss(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    await this.prHealthService.dismissFinding(req.user.orgId, id);
    return { success: true };
  }

  @Put('rules/:ruleId/threshold')
  async updateThreshold(
    @Req() req: AuthenticatedRequest,
    @Param('ruleId') ruleId: string,
    @Body() body: Record<string, unknown>,
  ) {
    const { value } = validate(z.object({ value: z.number().min(0, 'value must be a non-negative number') }), body);
    return this.prHealthService.updateRuleThreshold(req.user.orgId, ruleId, value);
  }
}
