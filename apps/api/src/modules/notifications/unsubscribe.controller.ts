import {
  Controller,
  Get,
  Post,
  Param,
  Req,
  Res,
  HttpStatus,
  HttpCode,
  BadRequestException,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { getDb, unsubscribeTokens, users } from '@tinyops/db';
import { eq, and, or, isNull, gte } from 'drizzle-orm';
import { AppException } from '../../common/app-exception';
import { appConfig } from '../../common/app-config';
import { NotificationsService } from './notifications.service';
import { SuppressionService } from './suppression.service';
import { EmailQueueService } from './email-queue.service';
import { MANDATORY_CATEGORIES, DEFAULT_PREFERENCES, CATEGORY_LABELS, VALID_FREQUENCIES, ValidFrequency } from './constants';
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
  async getFrequencyConfirmation(
    @Param('token') token: string,
    @Param('category') category: string,
    @Param('frequency') frequency: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (!VALID_FREQUENCIES.includes(frequency as ValidFrequency)) {
      res.status(400).json({ statusCode: 400, message: 'invalid_frequency', error: 'Bad Request' });
      return;
    }

    if (!(category in DEFAULT_PREFERENCES)) {
      res.status(400).json({ statusCode: 400, message: 'unknown_category', error: 'Bad Request' });
      return;
    }

    const acceptsHtml = req.headers['accept']?.includes('text/html');
    if (acceptsHtml) {
      const frontendUrl = appConfig.frontendUrl;
      res.redirect(
        302,
        `${frontendUrl}/unsubscribe/${token}/confirm?category=${category}&frequency=${frequency}`,
      );
      return;
    }

    let resolved;
    try {
      resolved = await this.resolveToken(token);
    } catch {
      res.status(404).json({ statusCode: 404, message: 'Invalid or expired unsubscribe token' });
      return;
    }

    if (MANDATORY_CATEGORIES.includes(category)) {
      res.status(400).json({ statusCode: 400, message: 'mandatory', error: 'Bad Request' });
      return;
    }

    const effectivePref = await this.notificationsService.getEffectivePreference(
      resolved.userId,
      resolved.orgId,
      category,
    );

    const currentFrequency = effectivePref.emailFrequency;

    res.status(200).json({
      category,
      currentFrequency,
      targetFrequency: frequency,
      alreadyAtTarget: currentFrequency === frequency,
      categoryLabel: CATEGORY_LABELS[category] ?? category.replace(/_/g, ' '),
    });
  }

  @Post(':token/category/:category/frequency/:frequency')
  @HttpCode(200)
  async confirmFrequencyChange(
    @Param('token') token: string,
    @Param('category') category: string,
    @Param('frequency') frequency: string,
  ) {
    if (!VALID_FREQUENCIES.includes(frequency as ValidFrequency)) {
      throw new BadRequestException('invalid_frequency');
    }

    if (!(category in DEFAULT_PREFERENCES)) {
      throw new BadRequestException('unknown_category');
    }

    const resolved = await this.resolveToken(token);

    if (MANDATORY_CATEGORIES.includes(category)) {
      throw new BadRequestException('mandatory');
    }

    const currentPref = await this.notificationsService.getEffectivePreference(
      resolved.userId,
      resolved.orgId,
      category,
    );
    const previousFrequency = currentPref.emailFrequency;

    if (previousFrequency === frequency) {
      return {
        success: true,
        category,
        frequency,
        categoryLabel: CATEGORY_LABELS[category] ?? category.replace(/_/g, ' '),
        alreadyAtTarget: true,
        undoAvailable: false,
      };
    }

    await this.notificationsService.updatePreference(
      resolved.userId,
      resolved.orgId,
      category,
      { emailFrequency: frequency },
      { source: NOTIFICATION_UPDATE_SOURCES.UNSUBSCRIBE_TOKEN, actorId: resolved.userId },
    );

    void this.queuePreferenceChangeAlert(resolved.userId, resolved.orgId, [category], {
      token,
      previousFrequency,
    }).catch((err) => logger.error({ err, userId: resolved.userId }, 'Failed to queue preference change alert'));

    return {
      success: true,
      category,
      frequency,
      previousFrequency,
      categoryLabel: CATEGORY_LABELS[category] ?? category.replace(/_/g, ' '),
      alreadyAtTarget: false,
      undoAvailable: true,
      undoExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    };
  }

  private async queuePreferenceChangeAlert(
    userId: string,
    orgId: string,
    categories: string[],
    options?: { token?: string; previousFrequency?: string },
  ): Promise<void> {
    const suppressionKey = `pref-change-alert:${orgId}:${userId}`;
    const { suppressed } = await this.suppressionService.isSuppressed(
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
    const undoUrl = options?.token && options?.previousFrequency && categories.length === 1
      ? `${frontendUrl}/unsubscribe/${options.token}/confirm?category=${categories[0]}&frequency=${options.previousFrequency}`
      : null;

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
        undoUrl,
      },
      notificationId: null,
    });
  }

  private async resolveToken(
    token: string,
  ): Promise<{ userId: string; orgId: string; expiresAt: string | null }> {
    if (!/^[a-f0-9]{64}$/.test(token)) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Invalid unsubscribe token format',
        status: HttpStatus.BAD_REQUEST,
        recoverable: false,
      });
    }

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
