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
import { AnalyticsService } from './analytics.service';
import { AppException } from '../../common/app-exception';

const VALID_PERIODS = ['24h', '7d', '30d'] as const;
type Period = (typeof VALID_PERIODS)[number];

@Controller('api/analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('dashboard')
  @UseGuards(JwtGuard, OrgGuard)
  async getDashboard(
    @Req() req: AuthenticatedRequest,
    @Query('period') period: string = '7d',
  ) {
    if (!VALID_PERIODS.includes(period as Period)) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: `Invalid period: ${period}. Must be one of: ${VALID_PERIODS.join(', ')}`, status: HttpStatus.BAD_REQUEST });
    }
    return this.analyticsService.getDashboard(req.user.orgId, period as Period);
  }

  @Get('dashboard-summary')
  @UseGuards(JwtGuard, OrgGuard)
  async getDashboardSummary(@Req() req: AuthenticatedRequest) {
    return this.analyticsService.getDashboardSummary(req.user.orgId);
  }

  @Get('pack/:packId')
  @UseGuards(JwtGuard, OrgGuard)
  async getPackAnalytics(
    @Req() req: AuthenticatedRequest,
    @Param('packId') packId: string,
    @Query('period') period: string = '7d',
  ) {
    if (!VALID_PERIODS.includes(period as Period)) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: `Invalid period: ${period}. Must be one of: ${VALID_PERIODS.join(', ')}`, status: HttpStatus.BAD_REQUEST });
    }
    return this.analyticsService.getPackAnalytics(req.user.orgId, packId, period as Period);
  }

  @Get('heartbeat')
  @UseGuards(JwtGuard, OrgGuard)
  async getHeartbeat(
    @Req() req: AuthenticatedRequest,
    @Query('limit') limitStr?: string,
  ) {
    const limit = limitStr ? Math.min(parseInt(limitStr, 10) || 50, 100) : 50;
    return this.analyticsService.getHeartbeat(req.user.orgId, limit);
  }
}
