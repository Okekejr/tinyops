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
    return this.integrationsService.connect(req.user.orgId, provider, credentials, req.user.userId);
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
      const raw = await this.integrationsService.fetchData(
        req.user.orgId,
        provider,
        check,
        { repo, channel },
      );
      let value: unknown;
      if (Array.isArray(raw)) {
        if (raw.length === 0) {
          value = 0;
        } else if ('value' in raw[0] && typeof raw[0].value === 'number') {
          value = Math.max(...raw.map((item: { value: number }) => item.value));
        } else if ('value' in raw[0] && typeof raw[0].value === 'string') {
          value = raw[0].value;
        } else {
          value = raw.length;
        }
      } else if (raw != null && typeof raw === 'object' && 'value' in (raw as Record<string, unknown>)) {
        value = (raw as Record<string, unknown>).value;
      } else {
        value = raw;
      }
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
    const limit = Math.min(Number(query.limit) || 10, 25);
    return this.integrationsService.getHealthTransitions(req.user.orgId, provider, limit);
  }

  @Get(':provider/health-timeline')
  async getHealthTimeline(
    @Param('provider', ParseProviderPipe) provider: string,
    @Req() req: AuthenticatedRequest,
    @Query() query: { days?: string },
  ) {
    const days = Math.min(Number(query.days) || 30, 90);
    return this.integrationsService.getHealthTimeline(req.user.orgId, provider, days);
  }
}
