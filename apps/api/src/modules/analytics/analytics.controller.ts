import {
  Controller,
  Get,
  Param,
  Query,
  Req,
  UseGuards,
  HttpStatus,
} from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AnalyticsService } from './analytics.service';
import { AppException } from '../../common/app-exception';

const VALID_PERIODS = ['24h', '7d', '30d'] as const;
type Period = (typeof VALID_PERIODS)[number];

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
    if (!VALID_PERIODS.includes(period as Period)) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: `Invalid period: ${period}. Must be one of: ${VALID_PERIODS.join(', ')}`, status: HttpStatus.BAD_REQUEST });
    }
    return this.analyticsService.getDashboard(req.user.orgId, period as Period, repo);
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
    if (!VALID_PERIODS.includes(period as Period)) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: `Invalid period: ${period}. Must be one of: ${VALID_PERIODS.join(', ')}`, status: HttpStatus.BAD_REQUEST });
    }
    return this.analyticsService.getPackAnalytics(req.user.orgId, packId, period as Period, repo);
  }

  @Get('heartbeat')
  async getHeartbeat(
    @Req() req: AuthenticatedRequest,
    @Query('limit') limitStr?: string,
    @Query('repo') repo?: string,
  ) {
    const limit = limitStr ? Math.min(parseInt(limitStr, 10) || 50, 100) : 50;
    return this.analyticsService.getHeartbeat(req.user.orgId, limit, repo);
  }
}
