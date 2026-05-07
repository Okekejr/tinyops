import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { OverridesService } from './overrides.service';
import { logger as rootLogger } from '../../common/logger';

const log = rootLogger.child({ service: 'OverrideExpiryScheduler' });

@Injectable()
export class OverrideExpiryScheduler {
  constructor(private readonly overridesService: OverridesService) {}

  @Cron('*/30 * * * *')
  async handleExpiry() {
    try {
      const { processed } = await this.overridesService.expireManualOverrides();
      if (processed > 0) {
        log.info({ processed }, 'Override expiry cron completed');
      }
    } catch (err) {
      log.error({ err }, 'Override expiry cron failed');
    }
  }
}
