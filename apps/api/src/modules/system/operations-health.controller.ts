import { Controller, Get, Post, Param, Req, UseGuards, ParseUUIDPipe } from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { Audit } from '../../common/interceptors/audit.interceptor';
import { FAILED_OPERATION_STATUS } from '@tinyops/shared';
import { FailedOperationsService } from './failed-operations.service';
import { OperationsRetryService } from './operations-retry.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { ActiveOperationsService } from './active-operations.service';

@Controller('api/operations-health')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
@Roles('owner', 'admin')
export class OperationsHealthController {
  constructor(
    private readonly failedOps: FailedOperationsService,
    private readonly retryService: OperationsRetryService,
    private readonly integrationsService: IntegrationsService,
    private readonly activeOps: ActiveOperationsService,
  ) {}

  @Get('summary')
  async getSummary(@Req() req: AuthenticatedRequest) {
    const orgId = req.user.orgId;
    const openCount = await this.failedOps.countOpen(orgId);
    const aggregated = await this.failedOps.getAggregated(orgId);
    const criticalCount = aggregated
      .filter(g => g.severity === 'critical')
      .reduce((sum, g) => sum + Number(g.count), 0);

    const githubHealth = await this.integrationsService.getIntegrationHealth(orgId, 'github');

    const status = criticalCount > 0 ? 'critical' : openCount > 0 ? 'degraded' : 'healthy';

    return {
      status,
      openCount,
      criticalCount,
      categories: aggregated,
      integrationHealth: [{
        provider: 'github',
        lastSuccessAt: githubHealth?.lastSuccessAt ?? null,
        status: this.deriveIntegrationStatus(githubHealth),
      }],
    };
  }

  @Get('detail')
  async getDetail(@Req() req: AuthenticatedRequest) {
    const orgId = req.user.orgId;
    const open = await this.failedOps.listByOrg(orgId, { status: FAILED_OPERATION_STATUS.OPEN, limit: 50 });
    const recentResolved = await this.failedOps.getRecentResolved(orgId, 10);
    const active = this.activeOps.getAll();
    return { open, recentResolved, active };
  }

  @Post(':id/retry')
  @Audit({ action: 'operations_health.retry', resourceType: 'failed_operation' })
  async retry(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.retryService.retry(id, req.user.orgId, req.user.userId);
  }

  @Post(':id/dismiss')
  @Audit({ action: 'operations_health.dismiss', resourceType: 'failed_operation' })
  async dismiss(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const result = await this.failedOps.resolve(id, req.user.orgId, 'dismiss');
    return result ?? {};
  }

  private deriveIntegrationStatus(health: { lastSuccessAt: string } | null) {
    if (!health) return 'unknown';
    const age = Date.now() - new Date(health.lastSuccessAt).getTime();
    if (age > 60 * 60 * 1000) return 'stale';
    return 'connected';
  }
}
