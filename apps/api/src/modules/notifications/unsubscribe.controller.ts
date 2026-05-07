import {
  Controller,
  Get,
  Post,
  Param,
  Res,
  HttpStatus,
  HttpCode,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { getDb, unsubscribeTokens, users } from '@tinyops/db';
import { eq, and, or, isNull, gte } from 'drizzle-orm';
import { AppException } from '../../common/app-exception';
import { appConfig } from '../../common/app-config';
import { NotificationsService } from './notifications.service';
import { SuppressionService } from './suppression.service';
import { EmailQueueService } from './email-queue.service';
import { MANDATORY_CATEGORIES, DEFAULT_PREFERENCES } from './constants';
import { Public } from '../auth/decorators/public.decorator';
import { UnsubscribeThrottleGuard } from '../../common/guards/unsubscribe-throttle.guard';
import { NOTIFICATION_UPDATE_SOURCES } from '@tinyops/shared';
import { logger } from '../../common/logger';

@Public()
@UseGuards(UnsubscribeThrottleGuard)
@Controller('api/unsubscribe')
export class UnsubscribeController {
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly suppressionService: SuppressionService,
    private readonly emailQueueService: EmailQueueService,
  ) {}

  @Get(':token')
  async getPreferences(@Param('token') token: string) {
    const resolved = await this.resolveToken(token);
    const preferences = await this.notificationsService.getAllPreferences(
      resolved.userId,
      resolved.orgId,
    );
    return { preferences, expiresAt: resolved.expiresAt };
  }

  @Post(':token/category/:category')
  @HttpCode(200)
  async unsubscribeFromCategory(
    @Param('token') token: string,
    @Param('category') category: string,
  ) {
    if (!(category in DEFAULT_PREFERENCES)) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: `Unknown notification category: ${category}`,
        status: HttpStatus.BAD_REQUEST,
        recoverable: false,
      });
    }

    const resolved = await this.resolveToken(token);

    if (MANDATORY_CATEGORIES.includes(category)) {
      return { success: false, message: 'This category cannot be disabled.' };
    }

    await this.notificationsService.updatePreference(
      resolved.userId,
      resolved.orgId,
      category,
      { emailEnabled: false },
      { source: NOTIFICATION_UPDATE_SOURCES.UNSUBSCRIBE_TOKEN, actorId: resolved.userId },
    );

    void this.queuePreferenceChangeAlert(resolved.userId, resolved.orgId, [category])
      .catch((err) => logger.error({ err, userId: resolved.userId }, 'Failed to queue preference change alert'));

    return { success: true };
  }

  @Post(':token/all')
  @HttpCode(200)
  async unsubscribeFromAll(@Param('token') token: string) {
    const resolved = await this.resolveToken(token);
    await this.notificationsService.batchDisableNonMandatory(
      resolved.userId,
      resolved.orgId,
      { source: NOTIFICATION_UPDATE_SOURCES.UNSUBSCRIBE_TOKEN, actorId: resolved.userId },
    );

    const disabledCategories = Object.keys(DEFAULT_PREFERENCES)
      .filter((c) => !MANDATORY_CATEGORIES.includes(c));
    void this.queuePreferenceChangeAlert(resolved.userId, resolved.orgId, disabledCategories)
      .catch((err) => logger.error({ err, userId: resolved.userId }, 'Failed to queue preference change alert'));

    return { success: true };
  }

  @Post(':token/category/:category/enable')
  @HttpCode(200)
  async resubscribeToCategory(
    @Param('token') token: string,
    @Param('category') category: string,
  ) {
    if (!(category in DEFAULT_PREFERENCES)) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: `Unknown notification category: ${category}`,
        status: HttpStatus.BAD_REQUEST,
        recoverable: false,
      });
    }

    if (MANDATORY_CATEGORIES.includes(category)) {
      return { success: true, note: 'This category is mandatory and always enabled' };
    }

    const resolved = await this.resolveToken(token);
    await this.notificationsService.updatePreference(
      resolved.userId,
      resolved.orgId,
      category,
      { emailEnabled: true },
      { source: NOTIFICATION_UPDATE_SOURCES.UNSUBSCRIBE_TOKEN, actorId: resolved.userId },
    );
    return { success: true };
  }

  @Get(':token/category/:category/frequency/:frequency')
  async changeFrequency(
    @Param('token') token: string,
    @Param('category') category: string,
    @Param('frequency') frequency: string,
    @Res() res: Response,
  ) {
    const frontendUrl = appConfig.frontendUrl;

    if (!['immediate', 'daily_digest'].includes(frequency)) {
      return res.redirect(`${frontendUrl}/unsubscribe/${token}?error=invalid_frequency`);
    }

    if (!(category in DEFAULT_PREFERENCES)) {
      return res.redirect(`${frontendUrl}/unsubscribe/${token}?error=unknown_category`);
    }

    const resolved = await this.resolveToken(token);

    if (MANDATORY_CATEGORIES.includes(category)) {
      return res.redirect(`${frontendUrl}/unsubscribe/${token}?error=mandatory`);
    }

    await this.notificationsService.updatePreference(
      resolved.userId,
      resolved.orgId,
      category,
      { emailFrequency: frequency },
      { source: NOTIFICATION_UPDATE_SOURCES.UNSUBSCRIBE_TOKEN, actorId: resolved.userId },
    );

    return res.redirect(`${frontendUrl}/unsubscribe/${token}?updated=${category}`);
  }

  private async queuePreferenceChangeAlert(
    userId: string,
    orgId: string,
    categories: string[],
  ): Promise<void> {
    const suppressionKey = `pref-change-alert:${orgId}:${userId}`;
    const suppressed = await this.suppressionService.isSuppressed(
      orgId,
      'preference_change',
      suppressionKey,
    );
    if (suppressed) return;

    const db = getDb();
    const [user] = await db
      .select({ email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!user?.email) return;

    const frontendUrl = appConfig.frontendUrl;
    await this.emailQueueService.queueEmail({
      to: user.email,
      subject: 'Your notification preferences were changed',
      templateId: 'preference-change-alert',
      data: {
        userName: user.name ?? 'there',
        categories,
        timestamp: new Date().toISOString(),
        resetUrl: `${frontendUrl}/app/settings/notifications`,
        securityUrl: `${frontendUrl}/app/settings/account`,
        revokeUrl: `${frontendUrl}/app/settings/notifications?action=revoke`,
      },
      notificationId: null,
    });
  }

  private async resolveToken(
    token: string,
  ): Promise<{ userId: string; orgId: string; expiresAt: string | null }> {
    const db = getDb();
    const [record] = await db
      .select({
        userId: unsubscribeTokens.userId,
        orgId: unsubscribeTokens.orgId,
        expiresAt: unsubscribeTokens.expiresAt,
      })
      .from(unsubscribeTokens)
      .where(
        and(
          eq(unsubscribeTokens.token, token),
          or(
            isNull(unsubscribeTokens.expiresAt),
            gte(unsubscribeTokens.expiresAt, new Date()),
          ),
        ),
      )
      .limit(1);

    if (!record) {
      throw new AppException({
        code: 'NOT_FOUND',
        message: 'Invalid or expired unsubscribe token',
        status: HttpStatus.NOT_FOUND,
        recoverable: false,
      });
    }

    return {
      userId: record.userId,
      orgId: record.orgId,
      expiresAt: record.expiresAt?.toISOString() ?? null,
    };
  }
}
