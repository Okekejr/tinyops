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
} from '@nestjs/common';
import { JwtGuard } from '../auth/guards/jwt.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { getDb, users } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { NotificationsService } from './notifications.service';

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
      emailTemplateId: 'welcome',
      emailSubject: 'TinyOps test notification',
      emailData: {
        firstName: user.name ?? user.email.split('@')[0],
        workspaceName: 'Test',
        planName: 'Test',
        memberCount: 1,
        appUrl: process.env.FRONTEND_URL ?? 'http://localhost:3000',
      },
    });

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
    @Body() body: { emailEnabled?: boolean; emailFrequency?: string },
  ) {
    await this.notificationsService.updatePreference(
      req.user.userId,
      req.user.orgId,
      category,
      body,
    );
    return { success: true };
  }
}
