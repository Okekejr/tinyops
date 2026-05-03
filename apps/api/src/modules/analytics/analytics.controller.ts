import {
  Controller,
  Get,
  Param,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AnalyticsService } from './analytics.service';
import { validate } from '../../common/validate';
import { analyticsPeriodSchema } from '@tinyops/shared';

@Controller('api/analytics')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('dashboard')
  async getDashboard(
    @Req() req: AuthenticatedRequest,
    @Query('period') period: string = '7d',
    @Query('repo') repo?: string,
  ) {
    const validated = validate(analyticsPeriodSchema, { period, repo });
    return this.analyticsService.getDashboard(req.user.orgId, validated.period, validated.repo);
  }

  @Get('dashboard-summary')
  async getDashboardSummary(
    @Req() req: AuthenticatedRequest,
    @Query('repo') repo?: string,
  ) {
    return this.analyticsService.getDashboardSummary(req.user.orgId, repo);
  }

  @Get('pack/:packId')
  async getPackAnalytics(
    @Req() req: AuthenticatedRequest,
    @Param('packId') packId: string,
    @Query('period') period: string = '7d',
    @Query('repo') repo?: string,
  ) {
    const validated = validate(analyticsPeriodSchema, { period, repo });
    return this.analyticsService.getPackAnalytics(req.user.orgId, packId, validated.period, validated.repo);
  }

  @Get('heartbeat')
  async getHeartbeat(
    @Req() req: AuthenticatedRequest,
    @Query('limit') limitStr?: string,
    @Query('repo') repo?: string,
  ) {
    const { limit } = validate(z.object({ limit: z.coerce.number().int().positive().max(100).catch(50) }), { limit: limitStr });
    return this.analyticsService.getHeartbeat(req.user.orgId, limit, repo);
  }
}
