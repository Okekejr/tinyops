import {
  Controller,
  Get,
  Query,
  Req,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { AnalyticsService } from './analytics.service';

const VALID_PERIODS = ['7d', '30d'] as const;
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
      throw new BadRequestException(`Invalid period: ${period}. Must be one of: ${VALID_PERIODS.join(', ')}`);
    }
    const { getDb } = await import('@tinyops/db');
    const { sql: dsql } = await import('drizzle-orm');
    const db = getDb();
    const testResult = await db.execute(dsql.raw(`SELECT 1 AS test`));
    console.log('TEST RESULT:', JSON.stringify(testResult));
    return this.analyticsService.getDashboard(req.user.orgId, period as Period);
  }
}
