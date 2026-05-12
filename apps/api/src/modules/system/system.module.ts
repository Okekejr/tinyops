import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { SystemHealthController } from './system-health.controller';
import { SystemHealthService } from './system-health.service';
import { OperationsHealthController } from './operations-health.controller';
import { OperationsRetryService } from './operations-retry.service';
import { FailedOperationsCleanupScheduler } from './failed-operations-cleanup.scheduler';
import { FailedOperationsCleanupProcessor } from './failed-operations-cleanup.processor';
import { WebhookModule } from '../webhooks/webhook.module';
import { PoliciesModule } from '../policies/policies.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    WebhookModule,
    PoliciesModule,
    IntegrationsModule,
    NotificationsModule,
    BullModule.registerQueue({ name: 'system-maintenance' }),
  ],
  controllers: [SystemHealthController, OperationsHealthController],
  providers: [
    SystemHealthService,
    OperationsRetryService,
    FailedOperationsCleanupScheduler,
    FailedOperationsCleanupProcessor,
  ],
})
export class SystemModule {}
