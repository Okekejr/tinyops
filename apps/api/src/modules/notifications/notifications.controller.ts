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
import { z } from 'zod';
import { JwtGuard } from '../auth/guards/jwt.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { AppException } from '../../common/app-exception';
import { validate } from '../../common/validate';
import { quietHoursSchema, markReadSchema, limitOffsetSchema } from '@tinyops/shared';
import { getDb, users } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { NotificationsService } from './notifications.service';
import { appConfig } from '../../common/app-config';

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
    @Body() body: Record<string, unknown>,
  ) {
    const validated = validate(quietHoursSchema, body);
    await this.notificationsService.updateQuietHours(
      req.user.userId,
      req.user.orgId,
      validated,
    );
    return { success: true };
  }

  @Get('digest-status')
  async getDigestStatus(@Req() req: AuthenticatedRequest) {
    return this.notificationsService.getDigestStatus(
      req.user.userId,
      req.user.orgId,
    );
  }

  @Post('mark-category-read')
  async markCategoryRead(
    @Req() req: AuthenticatedRequest,
    @Body() body: { category: string },
  ) {
    if (!body.category || typeof body.category !== 'string' || body.category.startsWith('_')) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'category is required and must be a valid notification category',
        status: HttpStatus.BAD_REQUEST,
        recoverable: true,
      });
    }
    return this.notificationsService.markCategoryRead(
      req.user.userId,
      req.user.orgId,
      body.category,
    );
  }

  @Get()
  async getNotifications(
    @Req() req: AuthenticatedRequest,
    @Query('unreadOnly') unreadOnly?: string,
    @Query('category') category?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const pagination = validate(limitOffsetSchema, { limit, offset });
    return this.notificationsService.getNotifications(
      req.user.userId,
      req.user.orgId,
      {
        unreadOnly: unreadOnly === 'true',
        category: category || undefined,
        limit: pagination.limit,
        offset: pagination.offset,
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
    @Body() body: Record<string, unknown>,
  ) {
    const { ids } = validate(markReadSchema, body);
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
    const validated = validate(z.object({
      emailEnabled: z.boolean().optional(),
      emailFrequency: z.string().optional(),
    }), body);
    await this.notificationsService.updatePreference(
      req.user.userId,
      req.user.orgId,
      category,
      validated,
    );
    return { success: true };
  }
}
