import { Module, OnModuleInit, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsService } from './integrations.service';
import { IntegrationsPublicThrottleGuard } from '../../common/guards/integrations-public-throttle.guard';
import { PreviewCheckThrottleGuard } from '../../common/guards/preview-check-throttle.guard';
import { OrgScanService } from './org-scan.service';
import { IntegrationHealthSweepCron } from './integration-health-sweep.cron';
import { NotificationsModule } from '../notifications/notifications.module';
import { QUEUE_NAMES } from '../../common/queue-config';
import { SuggestionsModule } from '../suggestions/suggestions.module';
import { validateEncryptionKey } from './credential-encryption';
import { logger } from '../../common/logger';

@Module({
  imports: [
    forwardRef(() => NotificationsModule),
    forwardRef(() => SuggestionsModule),
    BullModule.registerQueue({ name: QUEUE_NAMES.SUGGESTIONS_SCAN }),
  ],
  controllers: [IntegrationsController],
  providers: [IntegrationsService, OrgScanService, IntegrationHealthSweepCron, IntegrationsPublicThrottleGuard, PreviewCheckThrottleGuard],
  exports: [IntegrationsService],
})
export class IntegrationsModule implements OnModuleInit {
  onModuleInit() {
    validateEncryptionKey();
    logger.info('ENCRYPTION_KEY validated');
  }
}
