import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  Req,
  UseGuards,
  HttpStatus,
} from '@nestjs/common';
import { JwtGuard } from '../auth/guards/jwt.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { AppException } from '../../common/app-exception';
import { getDb, users } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { NotificationsService } from './notifications.service';
import { appConfig } from '../../common/app-config';
import { validate } from '../../common/validate';
import { userNotificationPreferenceSchema } from '@tinyops/shared';
import { DEFAULT_PREFERENCES } from './constants';

@Controller('api/notifications')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Post('test')
  async sendTestNotification(@Req() req: AuthenticatedRequest) {
    const db = getDb();
    const [user] = await db
      .select({ email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, req.user.userId))
      .limit(1);

    if (!user) return { success: false, message: 'User not found' };

    await this.notificationsService.notify({
      orgId: req.user.orgId,
      category: 'team_updates',
      title: 'Test notification',
      body: 'This is a test notification to verify your settings are working.',
      actionUrl: '/settings?tab=notifications',
      resourceType: 'test',
      resourceId: 'test',
      severity: 'info',
      recipients: [
        { userId: req.user.userId, email: user.email, role: req.user.orgRole },
      ],
      emailTemplateId: 'notification-test',
      emailSubject: 'TinyOps test notification',
      emailData: {
        firstName: user.name ?? user.email.split('@')[0],
        appUrl: appConfig.frontendUrl,
      },
    });

    return { success: true };
  }

  @Get('quiet-hours')
  async getQuietHours(@Req() req: AuthenticatedRequest) {
    return this.notificationsService.getQuietHours(
      req.user.userId,
      req.user.orgId,
    );
  }

  @Patch('quiet-hours')
  async updateQuietHours(
    @Req() req: AuthenticatedRequest,
    @Body() body: {
      enabled: boolean;
      start: string;
      end: string;
      timezone: string;
    },
  ) {
    const startNum = parseInt(body.start, 10);
    const endNum = parseInt(body.end, 10);
    if (
      typeof body.enabled !== 'boolean' ||
      isNaN(startNum) || startNum < 0 || startNum > 23 ||
      isNaN(endNum) || endNum < 0 || endNum > 23 ||
      typeof body.timezone !== 'string' || body.timezone.length > 64
    ) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Invalid quiet hours configuration: start/end must be 0-23, timezone max 64 chars',
        status: HttpStatus.BAD_REQUEST,
      });
    }

    try {
      Intl.DateTimeFormat(undefined, { timeZone: body.timezone });
    } catch {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Invalid timezone',
        status: HttpStatus.BAD_REQUEST,
      });
    }

    await this.notificationsService.updateQuietHours(
      req.user.userId,
      req.user.orgId,
      { enabled: body.enabled, start: body.start, end: body.end, timezone: body.timezone },
    );
    return { success: true };
  }

  @Get()
  async getNotifications(
    @Req() req: AuthenticatedRequest,
    @Query('unreadOnly') unreadOnly?: string,
    @Query('category') category?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const parsedLimit = Math.min(Math.max(parseInt(limit ?? '20', 10) || 20, 1), 100);
    const parsedOffset = Math.max(parseInt(offset ?? '0', 10) || 0, 0);
    return this.notificationsService.getNotifications(
      req.user.userId,
      req.user.orgId,
      {
        unreadOnly: unreadOnly === 'true',
        category: category || undefined,
        limit: parsedLimit,
        offset: parsedOffset,
      },
    );
  }

  @Get('unread-count')
  async getUnreadCount(@Req() req: AuthenticatedRequest) {
    const count = await this.notificationsService.getUnreadCount(
      req.user.userId,
      req.user.orgId,
    );
    return { count };
  }

  @Post('mark-read')
  async markRead(
    @Req() req: AuthenticatedRequest,
    @Body() body: { ids?: string[] },
  ) {
    const ids = Array.isArray(body?.ids) ? body.ids.slice(0, 100) : [];
    await this.notificationsService.markRead(req.user.userId, ids);
    return { success: true };
  }

  @Post('mark-all-read')
  async markAllRead(@Req() req: AuthenticatedRequest) {
    await this.notificationsService.markAllRead(
      req.user.userId,
      req.user.orgId,
    );
    return { success: true };
  }

  @Post('mark-category-read')
  async markCategoryRead(
    @Req() req: AuthenticatedRequest,
    @Body() body: { category?: string },
  ) {
    const category = typeof body?.category === 'string' ? body.category : '';
    if (!category || !Object.hasOwn(DEFAULT_PREFERENCES, category)) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Invalid or missing category',
        status: HttpStatus.BAD_REQUEST,
      });
    }

    return this.notificationsService.markCategoryRead(
      req.user.userId,
      req.user.orgId,
      category,
    );
  }

  @Get('preferences')
  async getPreferences(@Req() req: AuthenticatedRequest) {
    return this.notificationsService.getAllPreferences(
      req.user.userId,
      req.user.orgId,
    );
  }

  @Patch('preferences/:category')
  async updatePreference(
    @Req() req: AuthenticatedRequest,
    @Param('category') category: string,
    @Body() body: Record<string, unknown>,
  ) {
    if (!Object.hasOwn(DEFAULT_PREFERENCES, category)) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Unknown notification category',
        status: HttpStatus.BAD_REQUEST,
      });
    }

    const data = validate(userNotificationPreferenceSchema, body);
    await this.notificationsService.updatePreference(
      req.user.userId,
      req.user.orgId,
      category,
      {
        emailEnabled: data.emailEnabled,
        emailFrequency: data.emailFrequency,
      },
    );
    return { success: true };
  }
}
