import { Module, OnModuleInit } from '@nestjs/common';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsService } from './integrations.service';
import { IntegrationsPublicThrottleGuard } from '../../common/guards/integrations-public-throttle.guard';
import { OrgScanService } from './org-scan.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { validateEncryptionKey } from './credential-encryption';
import { logger } from '../../common/logger';

@Module({
  imports: [NotificationsModule],
  controllers: [IntegrationsController],
  providers: [IntegrationsService, OrgScanService, IntegrationsPublicThrottleGuard],
  exports: [IntegrationsService],
})
export class IntegrationsModule implements OnModuleInit {
  onModuleInit() {
    validateEncryptionKey();
    logger.info('ENCRYPTION_KEY validated');
  }
}
