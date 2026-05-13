import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  Req,
  Inject,
  UseGuards,
  HttpStatus,
  type OnModuleInit,
  type OnModuleDestroy,
} from '@nestjs/common';
import type IORedis from 'ioredis';
import { JwtGuard } from '../auth/guards/jwt.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { AppException } from '../../common/app-exception';
import { getDb, users, notificationDeliveryLog } from '@tinyops/db';
import { eq, and, desc, gte, sql } from 'drizzle-orm';
import { NotificationsService } from './notifications.service';
import { NotificationTriggerProcessor } from './notification-trigger.processor';
import { ProcessorHeartbeatService } from './processor-heartbeat.service';
import { SuppressionService } from './suppression.service';
import { appConfig } from '../../common/app-config';
import { validate } from '../../common/validate';
import { userNotificationPreferenceSchema, quietHoursSchema, markReadSchema, limitOffsetSchema, NOTIFICATION_UPDATE_SOURCES } from '@tinyops/shared';
import { DEFAULT_PREFERENCES } from './constants';

@Controller('api/notifications')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class NotificationsController implements OnModuleInit, OnModuleDestroy {
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly triggerProcessor: NotificationTriggerProcessor,
    private readonly heartbeatService: ProcessorHeartbeatService,
    private readonly suppressionService: SuppressionService,
    @Inject('REDIS') private readonly redis: IORedis | null,
  ) {}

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
    const data = validate(quietHoursSchema, body);
    await this.notificationsService.updateQuietHours(
      req.user.userId,
      req.user.orgId,
      data,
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

  private testDigestTimestamps = new Map<string, number>();
  private readonly TEST_DIGEST_WINDOW_MS = 300_000;
  private cleanupInterval?: ReturnType<typeof setInterval>;

  onModuleInit() {
    this.cleanupInterval = setInterval(() => {
      const now = Date.now();
      for (const [key, ts] of this.testDigestTimestamps) {
        if (now - ts > this.TEST_DIGEST_WINDOW_MS) {
          this.testDigestTimestamps.delete(key);
        }
      }
    }, 600_000);
  }

  onModuleDestroy() {
    if (this.cleanupInterval) clearInterval(this.cleanupInterval);
  }

  @Post('send-test-digest')
  async sendTestDigest(@Req() req: AuthenticatedRequest) {
    const cacheKey = `test-digest:${req.user.userId}`;
    const lastSent = this.testDigestTimestamps.get(cacheKey);
    if (lastSent && Date.now() - lastSent < this.TEST_DIGEST_WINDOW_MS) {
      throw new AppException({
        code: 'RATE_LIMITED',
        message: 'You can send one test digest every 5 minutes.',
        status: HttpStatus.TOO_MANY_REQUESTS,
      });
    }

    const result = await this.notificationsService.sendTestDigest(
      req.user.userId,
      req.user.orgId,
    );

    if (result.sent) {
      this.testDigestTimestamps.set(cacheKey, Date.now());
    }

    return result;
  }

  @Get()
  async getNotifications(
    @Req() req: AuthenticatedRequest,
    @Query('unreadOnly') unreadOnly?: string,
    @Query('category') category?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const { limit: parsedLimit, offset: parsedOffset } = validate(limitOffsetSchema, { limit: limit ?? 20, offset: offset ?? 0 });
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
      { source: NOTIFICATION_UPDATE_SOURCES.AUTHENTICATED, actorId: req.user.userId },
    );
    return { success: true };
  }

  @Get('preferences/:category/history')
  async getPreferenceHistory(
    @Req() req: AuthenticatedRequest,
    @Param('category') category: string,
    @Query('limit') limitParam?: string,
  ) {
    if (!Object.hasOwn(DEFAULT_PREFERENCES, category)) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Unknown notification category',
        status: HttpStatus.BAD_REQUEST,
      });
    }

    const limit = Math.min(Math.max(Number(limitParam) || 20, 1), 50);
    return this.notificationsService.getPreferenceHistory(
      req.user.userId,
      req.user.orgId,
      category,
      limit,
    );
  }

  @Post('preferences/:category/undo')
  async undoPreferenceChange(
    @Req() req: AuthenticatedRequest,
    @Param('category') category: string,
  ) {
    if (!Object.hasOwn(DEFAULT_PREFERENCES, category)) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Unknown notification category',
        status: HttpStatus.BAD_REQUEST,
      });
    }

    return this.notificationsService.undoPreferenceChange(
      req.user.userId,
      req.user.orgId,
      category,
    );
  }

  @Post('revoke-unsubscribe-token')
  async revokeUnsubscribeToken(@Req() req: AuthenticatedRequest) {
    await this.notificationsService.revokeUnsubscribeToken(
      req.user.userId,
      req.user.orgId,
    );
    return {
      ok: true,
      message: 'Unsubscribe links revoked. New links will appear in your next email.',
    };
  }

  @Get('usage-check-status')
  async getUsageCheckStatus(@Req() req: AuthenticatedRequest) {
    if (!this.redis) return { lastCheckedAt: null };
    const lastChecked = await this.redis.get(`usage-check:${req.user.orgId}`);
    return { lastCheckedAt: lastChecked ?? null };
  }

  @Get('delivery-log')
  async getDeliveryLog(
    @Req() req: AuthenticatedRequest,
    @Query() query: { limit?: string; offset?: string; triggerType?: string },
  ) {
    const { orgId } = req.user;
    const limit = Math.min(Math.max(Number(query.limit) || 20, 1), 50);
    const offset = Math.min(Math.max(Number(query.offset) || 0, 0), 200);
    const db = getDb();

    const conditions = [eq(notificationDeliveryLog.orgId, orgId)];
    if (query.triggerType) {
      conditions.push(eq(notificationDeliveryLog.triggerType, query.triggerType));
    }

    return db
      .select()
      .from(notificationDeliveryLog)
      .where(and(...conditions))
      .orderBy(desc(notificationDeliveryLog.createdAt))
      .offset(offset)
      .limit(limit);
  }

  @Post('test-trigger')
  async sendTestTrigger(
    @Req() req: AuthenticatedRequest,
    @Body() body: { category: string },
  ) {
    const { orgId, userId } = req.user;
    await this.triggerProcessor.processTestTrigger(orgId, userId, body.category);
    return { sent: true };
  }

  @Get('suppression-health')
  getSuppressionHealth() {
    return this.suppressionService.getHealthStatus();
  }

  @Get('processor-health')
  async getProcessorHealth(@Req() req: AuthenticatedRequest) {
    const raw = await this.heartbeatService.getHealth();
    const deliveryLogFailures = await this.heartbeatService.getDeliveryLogFailures(req.user.orgId);
    const processors: Record<string, { status: 'healthy' | 'stale'; lastBeatAt: string | null }> = {};
    for (const [name, entry] of Object.entries(raw)) {
      processors[name] = {
        status: entry.stale ? 'stale' : 'healthy',
        lastBeatAt: entry.lastBeat ? new Date(entry.lastBeat).toISOString() : null,
      };
    }
    return { processors, deliveryLogFailures };
  }

  @Get('delivery-stats')
  async getDeliveryStats(@Req() req: AuthenticatedRequest) {
    return this.notificationsService.getDeliveryStats(req.user.orgId);
  }

  @Get('audit-trail')
  async getAuditTrail(@Req() req: AuthenticatedRequest) {
    const db = getDb();
    const entries = await db
      .select({
        id: notificationDeliveryLog.id,
        category: notificationDeliveryLog.category,
        title: notificationDeliveryLog.title,
        status: notificationDeliveryLog.status,
        createdAt: notificationDeliveryLog.createdAt,
        recipientCount: notificationDeliveryLog.recipientCount,
      })
      .from(notificationDeliveryLog)
      .where(eq(notificationDeliveryLog.orgId, req.user.orgId))
      .orderBy(desc(notificationDeliveryLog.createdAt))
      .limit(20);

    return { entries };
  }

  @Get('delivery-health-history')
  async getDeliveryHealthHistory(@Req() req: AuthenticatedRequest) {
    const db = getDb();
    const history = await db
      .select({
        date: sql<string>`DATE(${notificationDeliveryLog.createdAt})`,
        total: sql<number>`COUNT(*)::int`,
        failed: sql<number>`SUM(CASE WHEN ${notificationDeliveryLog.status} = 'failed' THEN 1 ELSE 0 END)::int`,
      })
      .from(notificationDeliveryLog)
      .where(and(
        eq(notificationDeliveryLog.orgId, req.user.orgId),
        gte(notificationDeliveryLog.createdAt, sql`NOW() - INTERVAL '30 days'`),
      ))
      .groupBy(sql`DATE(${notificationDeliveryLog.createdAt})`)
      .orderBy(sql`DATE(${notificationDeliveryLog.createdAt})`)
      .limit(30);

    return history.map((day) => ({
      date: day.date,
      fromHealthy: day.failed === 0,
      toHealthy: day.failed === 0,
      createdAt: day.date,
      trigger: 'automatic',
      provider: 'notifications',
    }));
  }
}
