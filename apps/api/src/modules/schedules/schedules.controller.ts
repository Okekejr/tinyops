import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Body,
  UseGuards,
  Req,
  HttpStatus,
} from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { BusinessHoursService } from './business-hours.service';
import { FreezeWindowService } from './freeze-window.service';
import type { BusinessHoursSchedule } from '@tinyops/shared';
import { AppException } from '../../common/app-exception';

@Controller('api/schedules')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class SchedulesController {
  constructor(
    private readonly businessHoursService: BusinessHoursService,
    private readonly freezeWindowService: FreezeWindowService,
  ) {}

  @Get('business-hours')
  async getBusinessHours(@Req() req: AuthenticatedRequest) {
    const bh = await this.businessHoursService.getByOrgId(req.user.orgId);
    return bh ?? { schedule: null, isEnabled: false };
  }

  @Put('business-hours')
  @Roles('owner', 'admin')
  async upsertBusinessHours(
    @Req() req: AuthenticatedRequest,
    @Body() body: { schedule: BusinessHoursSchedule },
  ) {
    if (!body.schedule) throw new AppException({ code: 'VALIDATION_FAILED', message: 'schedule is required', status: HttpStatus.BAD_REQUEST });
    return this.businessHoursService.upsert(req.user.orgId, body.schedule);
  }

  @Get('business-hours/status')
  async getBusinessHoursStatus(@Req() req: AuthenticatedRequest) {
    const isBusinessHours = await this.businessHoursService.isCurrentlyBusinessHours(req.user.orgId);
    return { isBusinessHours };
  }

  @Get('timezone')
  async getTimezone(@Req() req: AuthenticatedRequest) {
    const timezone = await this.businessHoursService.getOrgTimezone(req.user.orgId);
    return { timezone };
  }

  @Put('timezone')
  @Roles('owner', 'admin')
  async setTimezone(
    @Req() req: AuthenticatedRequest,
    @Body() body: { timezone: string },
  ) {
    if (!body.timezone) throw new AppException({ code: 'VALIDATION_FAILED', message: 'timezone is required', status: HttpStatus.BAD_REQUEST });
    try {
      Intl.DateTimeFormat(undefined, { timeZone: body.timezone });
    } catch {
      throw new AppException({ code: 'VALIDATION_FAILED', message: `Invalid timezone: ${body.timezone}`, status: HttpStatus.BAD_REQUEST });
    }
    return this.businessHoursService.setOrgTimezone(req.user.orgId, body.timezone);
  }

  @Get('freeze-windows')
  async listFreezeWindows(@Req() req: AuthenticatedRequest) {
    return this.freezeWindowService.findByOrg(req.user.orgId);
  }

  @Post('freeze-windows')
  @Roles('owner', 'admin')
  async createFreezeWindow(
    @Req() req: AuthenticatedRequest,
    @Body() body: { name: string; description?: string; startsAt: string; endsAt: string; isRecurring?: boolean; recurrenceRule?: unknown },
  ) {
    if (!body.name) throw new AppException({ code: 'VALIDATION_FAILED', message: 'name is required', status: HttpStatus.BAD_REQUEST });
    if (!body.startsAt || !body.endsAt) throw new AppException({ code: 'VALIDATION_FAILED', message: 'startsAt and endsAt are required', status: HttpStatus.BAD_REQUEST });
    return this.freezeWindowService.create(req.user.orgId, body as Parameters<FreezeWindowService['create']>[1], req.user.userId);
  }

  @Get('freeze-windows/status')
  async getFreezeStatus(@Req() req: AuthenticatedRequest) {
    return this.freezeWindowService.getFreezeStatus(req.user.orgId);
  }

  @Get('freeze-windows/:id')
  async getFreezeWindow(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const window = await this.freezeWindowService.findById(id);
    if (!window || window.orgId !== req.user.orgId) throw new AppException({ code: 'NOT_FOUND', message: 'Freeze window not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    return window;
  }

  @Put('freeze-windows/:id')
  @Roles('owner', 'admin')
  async updateFreezeWindow(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.freezeWindowService.update(id, req.user.orgId, body as Parameters<FreezeWindowService['update']>[2]);
  }

  @Delete('freeze-windows/:id')
  @Roles('owner', 'admin')
  async deleteFreezeWindow(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    await this.freezeWindowService.delete(id, req.user.orgId);
    return { success: true };
  }

  @Post('freeze-windows/:id/end')
  @Roles('owner', 'admin')
  async endFreezeWindowEarly(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.freezeWindowService.endEarly(id, req.user.orgId);
  }

  @Post('freeze-windows/quick')
  @Roles('owner', 'admin')
  async quickFreeze(
    @Req() req: AuthenticatedRequest,
    @Body() body: { durationMinutes: number; reason?: string },
  ) {
    if (!body.durationMinutes || body.durationMinutes <= 0) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'durationMinutes must be a positive number', status: HttpStatus.BAD_REQUEST });
    }
    return this.freezeWindowService.quickFreeze(
      req.user.orgId,
      body.durationMinutes,
      body.reason,
      req.user.userId,
    );
  }
}
