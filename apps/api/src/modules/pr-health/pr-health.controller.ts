import { Controller, Get, Post, Put, Param, Body, Query, Inject, UseGuards, Req, HttpStatus } from '@nestjs/common';
import { z } from 'zod';
import type IORedis from 'ioredis';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Audit } from '../../common/interceptors/audit.interceptor';
import { OrganizationsService } from '../organizations/organizations.service';
import { PrHealthService } from './pr-health.service';
import type { PlanType } from '@tinyops/shared';
import { AppException } from '../../common/app-exception';
import { ParseUuidOr404Pipe } from '../../common/pipes/parse-uuid-or-404.pipe';
import { snoozeFindingSchema, updateThresholdSchema } from '@tinyops/shared';
import { validate } from '../../common/validate';
import { getDb, findings, notificationDeliveryLog } from '@tinyops/db';
import { eq, and, desc, sql } from 'drizzle-orm';

const repoSchema = z.object({ newRepo: z.string().min(1).regex(/^[\w.-]+\/[\w.-]+$/) });
const scanSchema = z.object({ repo: z.string().min(1).regex(/^[\w.-]+\/[\w.-]+$/) });

@Controller('api/pr-health')
@UseGuards(JwtGuard, OrgGuard)
export class PrHealthController {
  constructor(
    private readonly prHealthService: PrHealthService,
    private readonly organizationsService: OrganizationsService,
    @Inject('REDIS') private readonly redis: IORedis | null,
  ) {}

  @Post('switch-repo')
  @UseGuards(RoleFreshnessGuard, RolesGuard)
  @Roles('owner', 'admin')
  @Audit({
    action: 'pr-health.repo_switched',
    resourceType: 'pack',
    getMetadata: (body) => ({ newRepo: (body as { newRepo?: string })?.newRepo }),
  })
  async switchRepo(@Req() req: AuthenticatedRequest, @Body() body: { newRepo: string }) {
    const parsed = repoSchema.safeParse(body);
    if (!parsed.success) throw new AppException({ code: 'VALIDATION_FAILED', message: 'newRepo must be a valid owner/repo string', status: HttpStatus.BAD_REQUEST });
    const org = await this.organizationsService.findById(req.user.orgId);
    return await this.prHealthService.startSwitch(req.user.orgId, parsed.data.newRepo, (org?.plan ?? 'free') as PlanType, req.user.userId);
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
  @UseGuards(RoleFreshnessGuard, RolesGuard)
  @Roles('owner', 'admin')
  @Audit({
    action: 'pr-health.scan_started',
    resourceType: 'pack',
    getMetadata: (body) => ({ repo: (body as { repo?: string })?.repo }),
  })
  async scan(@Req() req: AuthenticatedRequest, @Body() body: { repo: string }) {
    const parsed = scanSchema.safeParse(body);
    if (!parsed.success) throw new AppException({ code: 'VALIDATION_FAILED', message: 'repo must be a valid owner/repo string', status: HttpStatus.BAD_REQUEST });
    return await this.prHealthService.startScan(req.user.orgId, parsed.data.repo, req.user.userId);
  }

  @Get('scan-status')
  async scanStatus(@Req() req: AuthenticatedRequest) {
    return await this.prHealthService.getScanState(req.user.orgId);
  }

  @Post('activate')
  @UseGuards(RoleFreshnessGuard, RolesGuard)
  @Roles('owner', 'admin')
  @Audit({
    action: 'pr-health.activated',
    resourceType: 'pack',
    getMetadata: (body) => ({ repo: (body as { repo?: string })?.repo }),
  })
  async activate(@Req() req: AuthenticatedRequest, @Body() body: { repo: string }) {
    if (!body.repo) throw new AppException({ code: 'VALIDATION_FAILED', message: 'repo is required', status: HttpStatus.BAD_REQUEST });
    const org = await this.organizationsService.findById(req.user.orgId);
    return this.prHealthService.activatePack(req.user.orgId, body.repo, (org?.plan ?? 'free') as PlanType);
  }

  @Post('deactivate')
  @UseGuards(RoleFreshnessGuard, RolesGuard)
  @Roles('owner', 'admin')
  @Audit({ action: 'pr-health.deactivated', resourceType: 'pack' })
  async deactivate(@Req() req: AuthenticatedRequest) {
    return this.prHealthService.deactivatePack(req.user.orgId);
  }

  @Get('status')
  async status(@Req() req: AuthenticatedRequest) {
    return this.prHealthService.getPackStatus(req.user.orgId);
  }

  @Get('last-check')
  async lastCheck(@Req() req: AuthenticatedRequest, @Query('repo') repo: string) {
    if (!repo) throw new AppException({ code: 'VALIDATION_FAILED', message: 'repo query param is required', status: HttpStatus.BAD_REQUEST });
    return this.prHealthService.getLastCheckTime(req.user.orgId, repo);
  }

  @Get('score')
  async score(@Req() req: AuthenticatedRequest, @Query('repo') repo: string) {
    if (!repo) throw new AppException({ code: 'VALIDATION_FAILED', message: 'repo query param is required', status: HttpStatus.BAD_REQUEST });
    return this.prHealthService.getHealthScore(req.user.orgId, repo);
  }

  @Get('findings')
  async getFindings(
    @Req() req: AuthenticatedRequest,
    @Query('repo') repo: string,
    @Query('limit') limitParam?: string,
    @Query('offset') offsetParam?: string,
  ) {
    if (!repo) throw new AppException({ code: 'VALIDATION_FAILED', message: 'repo query param is required', status: HttpStatus.BAD_REQUEST });
    const limit = limitParam ? Math.min(Math.max(parseInt(limitParam, 10) || 200, 1), 200) : 200;
    const offset = offsetParam ? Math.max(parseInt(offsetParam, 10) || 0, 0) : 0;
    return this.prHealthService.getActiveFindings(req.user.orgId, repo, { limit, offset });
  }

  @Get('findings/count')
  async getFindingsCount(
    @Req() req: AuthenticatedRequest,
    @Query('repo') repo: string,
  ) {
    if (!repo) throw new AppException({ code: 'VALIDATION_FAILED', message: 'repo query param is required', status: HttpStatus.BAD_REQUEST });
    const db = getDb();
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(findings)
      .where(and(eq(findings.orgId, req.user.orgId), eq(findings.repo, repo), eq(findings.status, 'active')));
    return { count: row?.count ?? 0 };
  }

  @Get('findings/snoozed')
  async getSnoozedFindings(
    @Req() req: AuthenticatedRequest,
    @Query('limit') limitParam?: string,
    @Query('offset') offsetParam?: string,
  ) {
    const limit = limitParam ? Math.min(Math.max(parseInt(limitParam, 10) || 200, 1), 200) : 200;
    const offset = offsetParam ? Math.max(parseInt(offsetParam, 10) || 0, 0) : 0;
    return this.prHealthService.getSnoozedFindings(req.user.orgId, { limit, offset });
  }

  @Post('findings/:id/snooze')
  @UseGuards(RoleFreshnessGuard, RolesGuard)
  @Roles('owner', 'admin')
  @Audit({ action: 'pr-health.finding_snoozed', resourceType: 'finding' })
  async snooze(@Req() req: AuthenticatedRequest, @Param('id', new ParseUuidOr404Pipe('Finding')) id: string, @Body() body: Record<string, unknown>) {
    const { days } = validate(snoozeFindingSchema, body);
    await this.prHealthService.snoozeFinding(req.user.orgId, id, days);
    return { success: true };
  }

  @Post('findings/:id/wake')
  @UseGuards(RoleFreshnessGuard, RolesGuard)
  @Roles('owner', 'admin')
  @Audit({ action: 'pr-health.finding_woken', resourceType: 'finding' })
  async wake(@Req() req: AuthenticatedRequest, @Param('id', new ParseUuidOr404Pipe('Finding')) id: string) {
    await this.prHealthService.wakeFinding(req.user.orgId, id);
    return { success: true };
  }

  @Post('findings/:id/dismiss')
  @UseGuards(RoleFreshnessGuard, RolesGuard)
  @Roles('owner', 'admin')
  @Audit({ action: 'pr-health.finding_dismissed', resourceType: 'finding' })
  async dismiss(@Req() req: AuthenticatedRequest, @Param('id', new ParseUuidOr404Pipe('Finding')) id: string) {
    await this.prHealthService.dismissFinding(req.user.orgId, id);
    return { success: true };
  }

  @Put('rules/:ruleId/threshold')
  @UseGuards(RoleFreshnessGuard, RolesGuard)
  @Roles('owner', 'admin')
  @Audit({
    action: 'pr-health.threshold_updated',
    resourceType: 'rule',
    getMetadata: (body) => ({ value: (body as { value?: number })?.value }),
  })
  async updateThreshold(
    @Req() req: AuthenticatedRequest,
    @Param('ruleId', new ParseUuidOr404Pipe('Rule')) ruleId: string,
    @Body() body: Record<string, unknown>,
  ) {
    const { value } = validate(updateThresholdSchema, body);
    return this.prHealthService.updateRuleThreshold(req.user.orgId, ruleId, value);
  }

  @Get('digest-status')
  async getDigestStatus(@Req() req: AuthenticatedRequest) {
    const db = getDb();
    const [latest] = await db
      .select({ lastAlertedAt: findings.lastAlertedAt })
      .from(findings)
      .where(and(eq(findings.orgId, req.user.orgId), eq(findings.status, 'active')))
      .orderBy(desc(findings.lastAlertedAt))
      .limit(1);

    const [lastDelivery] = await db
      .select({ status: notificationDeliveryLog.status })
      .from(notificationDeliveryLog)
      .where(and(
        eq(notificationDeliveryLog.orgId, req.user.orgId),
        eq(notificationDeliveryLog.triggerType, 'pr_health_digest'),
      ))
      .orderBy(desc(notificationDeliveryLog.createdAt))
      .limit(1);

    let membersLimitHit = false;
    let processingStatus: 'processing' | 'idle' = 'idle';
    let processingStartedAt: string | null = null;
    if (this.redis) {
      const [flag, processingTs] = await Promise.all([
        this.redis.get(`digest-members-overflow:${req.user.orgId}`),
        this.redis.get(`digest:processing:${req.user.orgId}`),
      ]);
      membersLimitHit = flag === 'true';
      if (processingTs) {
        const timestamp = Number(processingTs);
        if (!Number.isNaN(timestamp)) {
          processingStatus = 'processing';
          processingStartedAt = new Date(timestamp).toISOString();
        }
      }
    }

    return {
      lastDigestSentAt: latest?.lastAlertedAt?.toISOString() ?? null,
      lastDeliveryStatus: lastDelivery?.status ?? null,
      membersLimitHit,
      processingStatus,
      processingStartedAt,
    };
  }

  @Post('retry-recovery')
  @UseGuards(RoleFreshnessGuard, RolesGuard)
  @Roles('owner', 'admin')
  async retryRecovery(@Req() req: AuthenticatedRequest) {
    const result = await this.prHealthService.retryRecovery(req.user.orgId);
    return result;
  }

  @Post('force-cancel-scan')
  @UseGuards(RoleFreshnessGuard, RolesGuard)
  @Roles('owner', 'admin')
  async forceCancelScan(@Req() req: AuthenticatedRequest) {
    return this.prHealthService.forceCancelScan(req.user.orgId, req.user.userId);
  }

  @Post('force-cancel-switch')
  @UseGuards(RoleFreshnessGuard, RolesGuard)
  @Roles('owner', 'admin')
  async forceCancelSwitch(@Req() req: AuthenticatedRequest) {
    return this.prHealthService.forceCancelSwitch(req.user.orgId, req.user.userId);
  }
}
