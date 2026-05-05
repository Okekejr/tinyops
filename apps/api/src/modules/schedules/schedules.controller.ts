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
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { BusinessHoursService } from './business-hours.service';
import { FreezeWindowService } from './freeze-window.service';
import type { BusinessHoursSchedule } from '@tinyops/shared';
import {
  createFreezeWindowSchema,
  updateFreezeWindowSchema,
  quickFreezeSchema,
  endFreezeEarlySchema,
  setTimezoneSchema,
  businessHoursSchema,
  simulateBusinessHoursSchema,
} from '@tinyops/shared';
import { Audit } from '../../common/interceptors/audit.interceptor';
import { AppException } from '../../common/app-exception';
import { validate } from '../../common/validate';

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
    @Body() body: Record<string, unknown>,
  ) {
    const { schedule } = validate(businessHoursSchema, body);
    return this.businessHoursService.upsert(req.user.orgId, schedule as BusinessHoursSchedule);
  }

  @Get('business-hours/status')
  async getBusinessHoursStatus(@Req() req: AuthenticatedRequest) {
    const isBusinessHours = await this.businessHoursService.isCurrentlyBusinessHours(req.user.orgId);
    return { isBusinessHours };
  }

  @Post('business-hours/simulate')
  async simulateBusinessHours(
    @Req() req: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    const { time, day } = validate(simulateBusinessHoursSchema, body);
    const { schedule, timezone } = await this.businessHoursService.getScheduleAndTimezone(req.user.orgId);
    if (!schedule) return { isBusinessHours: true, reason: 'No business hours configured' };

    const isBusinessHours = await this.businessHoursService.simulateAt(req.user.orgId, day, time);

    const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    const daySchedule = schedule[dayNames[day]];
    const isOvernight = daySchedule && daySchedule.start > daySchedule.end;

    return {
      isBusinessHours,
      reason: isBusinessHours
        ? `${time} on ${dayNames[day]} is within business hours`
        : `${time} on ${dayNames[day]} is outside business hours`,
      schedule: daySchedule ? { start: daySchedule.start, end: daySchedule.end, overnight: !!isOvernight } : null,
      timezone,
    };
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
    @Body() body: Record<string, unknown>,
  ) {
    const { timezone } = validate(setTimezoneSchema, body);
    return this.businessHoursService.setOrgTimezone(req.user.orgId, timezone);
  }

  @Get('freeze-windows')
  async listFreezeWindows(@Req() req: AuthenticatedRequest) {
    return this.freezeWindowService.findByOrg(req.user.orgId);
  }

  @Post('freeze-windows')
  @Roles('owner', 'admin')
  @Audit({ action: 'freeze.created', resourceType: 'freeze' })
  async createFreezeWindow(
    @Req() req: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    const input = validate(createFreezeWindowSchema, body);
    return this.freezeWindowService.create(
      req.user.orgId,
      input as Parameters<FreezeWindowService['create']>[1],
      req.user.userId,
    );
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
  @Audit({ action: 'freeze.edited', resourceType: 'freeze' })
  async updateFreezeWindow(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const input = validate(updateFreezeWindowSchema, body);
    return this.freezeWindowService.update(id, req.user.orgId, input as Parameters<FreezeWindowService['update']>[2]);
  }

  @Delete('freeze-windows/:id')
  @Roles('owner', 'admin')
  @Audit({ action: 'freeze.deleted', resourceType: 'freeze' })
  async deleteFreezeWindow(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    await this.freezeWindowService.delete(id, req.user.orgId);
    return { success: true };
  }

  @Post('freeze-windows/:id/end')
  @Roles('owner', 'admin')
  async endFreezeWindowEarly(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const { reason } = validate(endFreezeEarlySchema, body);
    return this.freezeWindowService.endEarly(id, req.user.orgId, req.user.userId, reason);
  }

  @Post('freeze-windows/quick')
  @Roles('owner', 'admin')
  @Audit({ action: 'freeze.created', resourceType: 'freeze', getMetadata: (_body: unknown, _result: unknown) => ({ quickFreeze: true }) })
  async quickFreeze(
    @Req() req: AuthenticatedRequest,
    @Body() body: Record<string, unknown>,
  ) {
    const { durationMinutes, reason } = validate(quickFreezeSchema, body);
    return this.freezeWindowService.quickFreeze(
      req.user.orgId,
      durationMinutes,
      reason,
      req.user.userId,
    );
  }
}
