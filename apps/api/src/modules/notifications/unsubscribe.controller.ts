import {
  Controller,
  Get,
  Post,
  Param,
  Res,
  HttpStatus,
  HttpCode,
} from '@nestjs/common';
import type { Response } from 'express';
import { getDb, unsubscribeTokens } from '@tinyops/db';
import { eq, and, or, isNull, gte } from 'drizzle-orm';
import { AppException } from '../../common/app-exception';
import { appConfig } from '../../common/app-config';
import { NotificationsService } from './notifications.service';
import { MANDATORY_CATEGORIES, DEFAULT_PREFERENCES } from './constants';
import { Public } from '../auth/decorators/public.decorator';

@Public()
@Controller('api/unsubscribe')
export class UnsubscribeController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get(':token')
  async getPreferences(@Param('token') token: string) {
    const resolved = await this.resolveToken(token);
    return this.notificationsService.getAllPreferences(
      resolved.userId,
      resolved.orgId,
    );
  }

  @Post(':token/category/:category')
  @HttpCode(200)
  async unsubscribeFromCategory(
    @Param('token') token: string,
    @Param('category') category: string,
  ) {
    const resolved = await this.resolveToken(token);

    if (MANDATORY_CATEGORIES.includes(category)) {
      return { success: false, message: 'This category cannot be disabled.' };
    }

    await this.notificationsService.updatePreference(
      resolved.userId,
      resolved.orgId,
      category,
      { emailEnabled: false },
    );

    return { success: true };
  }

  @Post(':token/all')
  @HttpCode(200)
  async unsubscribeFromAll(@Param('token') token: string) {
    const resolved = await this.resolveToken(token);
    const prefs = await this.notificationsService.getAllPreferences(
      resolved.userId,
      resolved.orgId,
    );

    for (const pref of prefs) {
      if (!pref.mandatory) {
        await this.notificationsService.updatePreference(
          resolved.userId,
          resolved.orgId,
          pref.category,
          { emailEnabled: false },
        );
      }
    }

    return { success: true };
  }

  @Post(':token/category/:category/enable')
  @HttpCode(200)
  async resubscribeToCategory(
    @Param('token') token: string,
    @Param('category') category: string,
  ) {
    const resolved = await this.resolveToken(token);
    await this.notificationsService.updatePreference(
      resolved.userId,
      resolved.orgId,
      category,
      { emailEnabled: true },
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
    );

    return res.redirect(`${frontendUrl}/unsubscribe/${token}?updated=${category}`);
  }

  private async resolveToken(
    token: string,
  ): Promise<{ userId: string; orgId: string }> {
    const db = getDb();
    const [record] = await db
      .select({
        userId: unsubscribeTokens.userId,
        orgId: unsubscribeTokens.orgId,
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

    return record;
  }
}
