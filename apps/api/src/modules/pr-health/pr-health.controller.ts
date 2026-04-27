import { Controller, Get, Post, Put, Param, Body, Query, UseGuards, Req, BadRequestException } from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { OrganizationsService } from '../organizations/organizations.service';
import { PrHealthService } from './pr-health.service';
import type { PlanType } from '@tinyops/shared';

@Controller('api/pr-health')
@UseGuards(JwtGuard, OrgGuard)
export class PrHealthController {
  constructor(
    private readonly prHealthService: PrHealthService,
    private readonly organizationsService: OrganizationsService,
  ) {}

  @Post('switch-repo')
  async switchRepo(@Req() req: AuthenticatedRequest, @Body() body: { newRepo: string }) {
    if (!body.newRepo) throw new BadRequestException('newRepo is required');
    const org = await this.organizationsService.findById(req.user.orgId);
    return this.prHealthService.switchRepo(req.user.orgId, body.newRepo, (org?.plan ?? 'free') as PlanType);
  }

  @Post('scan')
  async scan(@Req() req: AuthenticatedRequest, @Body() body: { repo: string }) {
    if (!body.repo) throw new BadRequestException('repo is required');
    return this.prHealthService.scanRepository(req.user.orgId, body.repo);
  }

  @Post('activate')
  async activate(@Req() req: AuthenticatedRequest, @Body() body: { repo: string }) {
    if (!body.repo) throw new BadRequestException('repo is required');
    const org = await this.organizationsService.findById(req.user.orgId);
    return this.prHealthService.activatePack(req.user.orgId, body.repo, (org?.plan ?? 'free') as PlanType);
  }

  @Post('deactivate')
  async deactivate(@Req() req: AuthenticatedRequest) {
    return this.prHealthService.deactivatePack(req.user.orgId);
  }

  @Get('status')
  async status(@Req() req: AuthenticatedRequest) {
    return this.prHealthService.getPackStatus(req.user.orgId);
  }

  @Get('score')
  async score(@Req() req: AuthenticatedRequest, @Query('repo') repo: string) {
    if (!repo) throw new BadRequestException('repo query param is required');
    return this.prHealthService.getHealthScore(req.user.orgId, repo);
  }

  @Get('findings')
  async getFindings(@Req() req: AuthenticatedRequest, @Query('repo') repo: string) {
    if (!repo) throw new BadRequestException('repo query param is required');
    return this.prHealthService.getActiveFindings(req.user.orgId, repo);
  }

  @Post('findings/:id/snooze')
  async snooze(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: { days: number }) {
    if (!body.days || body.days < 1) throw new BadRequestException('days must be a positive number');
    await this.prHealthService.snoozeFinding(req.user.orgId, id, body.days);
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
    @Body() body: { value: number },
  ) {
    if (body.value === undefined || body.value === null || body.value < 0) {
      throw new BadRequestException('value must be a non-negative number');
    }
    return this.prHealthService.updateRuleThreshold(req.user.orgId, ruleId, body.value);
  }
}
