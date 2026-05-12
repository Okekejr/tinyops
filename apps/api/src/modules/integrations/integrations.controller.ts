import { Controller, Get, Post, Param, Body, Query, UseGuards, Req, Header, BadRequestException } from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Audit } from '../../common/interceptors/audit.interceptor';
import { IntegrationsService } from './integrations.service';
import { Public } from '../auth/decorators/public.decorator';
import { IntegrationsPublicThrottleGuard } from '../../common/guards/integrations-public-throttle.guard';
import { PreviewCheckThrottleGuard } from '../../common/guards/preview-check-throttle.guard';
import { OrgScanService } from './org-scan.service';
import { validate } from '../../common/validate';
import { connectIntegrationSchema, listReposQuerySchema } from '@tinyops/shared';
import { ParseProviderPipe } from './pipes/parse-provider.pipe';
import { logger } from '../../common/logger';
import { getDb, integrationHealthTransitions } from '@tinyops/db';
import { eq, and, desc, gte, lt } from 'drizzle-orm';

@Controller('api/integrations')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class IntegrationsController {
  constructor(
    private readonly integrationsService: IntegrationsService,
    private readonly orgScanService: OrgScanService,
  ) {}

  @Get()
  async list(@Req() req: AuthenticatedRequest) {
    return this.integrationsService.listByOrg(req.user.orgId);
  }

  @Post('github/scan-org')
  @Roles('owner', 'admin')
  @Audit({ action: 'integration.org-scan', resourceType: 'integration' })
  async scanOrg(@Req() req: AuthenticatedRequest) {
    return this.orgScanService.startScan(req.user.orgId);
  }

  @Get('github/scan-permissions')
  @Roles('owner', 'admin')
  async checkScanPermissions(@Req() req: AuthenticatedRequest) {
    return this.orgScanService.checkScanPermissions(req.user.orgId);
  }

  @Get('github/scan-progress')
  @Roles('owner', 'admin')
  async getScanProgress(@Req() req: AuthenticatedRequest) {
    return await this.orgScanService.getScanState(req.user.orgId);
  }

  @Post('github/scan-cancel')
  @Roles('owner', 'admin')
  async cancelScan(@Req() req: AuthenticatedRequest) {
    return this.orgScanService.cancelScan(req.user.orgId);
  }

  @Post('github/scan-cache/invalidate')
  @Roles('owner', 'admin')
  async invalidateScanCache(@Req() req: AuthenticatedRequest) {
    await this.orgScanService.invalidateCache(req.user.orgId);
    return { invalidated: true };
  }

  @Get('github/scan-status')
  @Roles('owner', 'admin')
  async getScanStatus(@Req() req: AuthenticatedRequest) {
    return await this.orgScanService.getLastScanTime(req.user.orgId);
  }

  @Post(':provider/connect')
  @Roles('owner', 'admin')
  @Audit({ action: 'integration.connected', resourceType: 'integration' })
  async connect(
    @Req() req: AuthenticatedRequest,
    @Param('provider', ParseProviderPipe) provider: string,
    @Body() body: Record<string, unknown>,
  ) {
    const credentials = validate(connectIntegrationSchema, body);
    return this.integrationsService.connect(req.user.orgId, provider, credentials);
  }

  @Post(':provider/disconnect')
  @Roles('owner', 'admin')
  @Audit({ action: 'integration.disconnected', resourceType: 'integration' })
  async disconnect(@Req() req: AuthenticatedRequest, @Param('provider', ParseProviderPipe) provider: string) {
    return this.integrationsService.disconnect(req.user.orgId, provider);
  }

  @Public()
  @UseGuards(IntegrationsPublicThrottleGuard)
  @Get(':provider/checks')
  @Header('Cache-Control', 'public, max-age=300')
  getChecks(@Param('provider', ParseProviderPipe) provider: string) {
    return this.integrationsService.getChecks(provider);
  }

  @Public()
  @UseGuards(IntegrationsPublicThrottleGuard)
  @Get(':provider/actions')
  @Header('Cache-Control', 'public, max-age=300')
  getActions(@Param('provider', ParseProviderPipe) provider: string) {
    return this.integrationsService.getActions(provider);
  }

  @Get(':provider/repos')
  async listRepos(
    @Req() req: AuthenticatedRequest,
    @Param('provider', ParseProviderPipe) provider: string,
    @Query('page') page?: string,
    @Query('per_page') perPage?: string,
    @Query('search') search?: string,
  ) {
    const query = validate(listReposQuerySchema, {
      page: page ?? 1,
      perPage: perPage ?? 30,
      search,
    });
    return this.integrationsService.listRepos(req.user.orgId, provider, query);
  }

  @Get(':provider/preview-check')
  @UseGuards(PreviewCheckThrottleGuard)
  async previewCheck(
    @Req() req: AuthenticatedRequest,
    @Param('provider', ParseProviderPipe) provider: string,
    @Query('check') check?: string,
    @Query('repo') repo?: string,
    @Query('channel') channel?: string,
  ) {
    if (!check) throw new BadRequestException('check query param is required');
    if (provider === 'webhook_payload') {
      throw new BadRequestException('Preview not supported for webhook payload triggers');
    }
    try {
      const value = await this.integrationsService.fetchData(
        req.user.orgId,
        provider,
        check,
        { repo, channel },
      );
      return { value, fetchedAt: new Date().toISOString() };
    } catch (error) {
      logger.warn({ err: error, provider, check, orgId: req.user.orgId }, 'Preview check failed');
      return { value: null, error: (error as Error).message, fetchedAt: new Date().toISOString() };
    }
  }

  @Get('health/overview')
  async getHealthOverview(@Req() req: AuthenticatedRequest) {
    return this.integrationsService.getHealthOverview(req.user.orgId);
  }

  @Get(':provider/health')
  async checkHealth(
    @Req() req: AuthenticatedRequest,
    @Param('provider', ParseProviderPipe) provider: string,
  ) {
    return this.integrationsService.checkHealth(req.user.orgId, provider);
  }

  @Post(':provider/health/check')
  async forceCheckHealth(
    @Req() req: AuthenticatedRequest,
    @Param('provider', ParseProviderPipe) provider: string,
  ) {
    return this.integrationsService.forceCheckHealth(req.user.orgId, provider);
  }

  @Get(':provider/verify')
  async verify(@Param('provider', ParseProviderPipe) provider: string, @Req() req: AuthenticatedRequest) {
    return this.integrationsService.verifyConnection(req.user.orgId, provider);
  }

  @Get(':provider/dependencies')
  async getDependencies(@Param('provider', ParseProviderPipe) provider: string, @Req() req: AuthenticatedRequest) {
    return this.integrationsService.getDependencyCount(req.user.orgId, provider);
  }

  @Get(':provider/dependencies/details')
  async getDependencyDetails(
    @Param('provider', ParseProviderPipe) provider: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.integrationsService.getDependencyDetails(
      req.user.orgId,
      provider,
    );
  }

  @Get(':provider/health-transitions')
  async getHealthTransitions(
    @Param('provider', ParseProviderPipe) provider: string,
    @Req() req: AuthenticatedRequest,
    @Query() query: { limit?: string },
  ) {
    const { orgId } = req.user;
    const limit = Math.min(Number(query.limit) || 10, 25);
    const db = getDb();

    return db
      .select()
      .from(integrationHealthTransitions)
      .where(
        and(
          eq(integrationHealthTransitions.orgId, orgId),
          eq(integrationHealthTransitions.provider, provider),
        ),
      )
      .orderBy(desc(integrationHealthTransitions.createdAt))
      .limit(limit);
  }

  @Get(':provider/health-timeline')
  async getHealthTimeline(
    @Param('provider', ParseProviderPipe) provider: string,
    @Req() req: AuthenticatedRequest,
    @Query() query: { days?: string },
  ) {
    const { orgId } = req.user;
    const days = Math.min(Number(query.days) || 30, 90);
    const db = getDb();
    const since = new Date(Date.now() - days * 24 * 3_600_000);

    const transitions = await db
      .select({
        toHealthy: integrationHealthTransitions.toHealthy,
        createdAt: integrationHealthTransitions.createdAt,
      })
      .from(integrationHealthTransitions)
      .where(and(
        eq(integrationHealthTransitions.orgId, orgId),
        eq(integrationHealthTransitions.provider, provider),
        gte(integrationHealthTransitions.createdAt, since),
      ))
      .orderBy(integrationHealthTransitions.createdAt)
      .limit(1000);

    const [priorTransition] = await db
      .select({ toHealthy: integrationHealthTransitions.toHealthy })
      .from(integrationHealthTransitions)
      .where(and(
        eq(integrationHealthTransitions.orgId, orgId),
        eq(integrationHealthTransitions.provider, provider),
        lt(integrationHealthTransitions.createdAt, since),
      ))
      .orderBy(desc(integrationHealthTransitions.createdAt))
      .limit(1);

    const segmentDuration = 4 * 3_600_000;
    const segmentCount = Math.ceil((days * 24 * 3_600_000) / segmentDuration);
    const initialState: 'healthy' | 'degraded' | 'unknown' = priorTransition
      ? (priorTransition.toHealthy ? 'healthy' : 'degraded')
      : 'unknown';

    const segments: Array<'healthy' | 'degraded' | 'unknown'> = Array(segmentCount).fill(initialState);

    for (const t of transitions) {
      const idx = Math.floor((new Date(t.createdAt!).getTime() - since.getTime()) / segmentDuration);
      if (idx >= 0 && idx < segmentCount) {
        segments[idx] = t.toHealthy ? 'healthy' : 'degraded';
      }
    }

    for (let i = 1; i < segmentCount; i++) {
      if (segments[i] === initialState && segments[i - 1] !== initialState && segments[i - 1] !== 'unknown') {
        segments[i] = segments[i - 1];
      }
    }

    const healthyCount = segments.filter(s => s === 'healthy').length;
    const knownCount = segments.filter(s => s !== 'unknown').length;
    const uptimePercent = knownCount > 0 ? Math.round(healthyCount / knownCount * 1000) / 10 : 100;

    return { segments, uptimePercent, lastIncidentAt: transitions.at(-1)?.createdAt ?? null };
  }
}
