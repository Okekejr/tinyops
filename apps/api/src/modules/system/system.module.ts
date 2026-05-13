import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { QUEUE_NAMES } from '../../common/queue-config';
import { SystemHealthController } from './system-health.controller';
import { SystemHealthService } from './system-health.service';
import { OperationsHealthController } from './operations-health.controller';
import { OperationsRetryService } from './operations-retry.service';
import { FailedOperationsCleanupScheduler } from './failed-operations-cleanup.scheduler';
import { FailedOperationsCleanupProcessor } from './failed-operations-cleanup.processor';
import { InfraEventBuffer } from '../../common/infra-event-buffer';
import { WebhookModule } from '../webhooks/webhook.module';
import { PoliciesModule } from '../policies/policies.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ExecutionsModule } from '../executions/executions.module';

@Module({
  imports: [
    WebhookModule,
    PoliciesModule,
    IntegrationsModule,
    NotificationsModule,
    ExecutionsModule,
    BullModule.registerQueue({ name: QUEUE_NAMES.SYSTEM_MAINTENANCE }),
  ],
  controllers: [SystemHealthController, OperationsHealthController],
  providers: [
    SystemHealthService,
    InfraEventBuffer,
    OperationsRetryService,
    FailedOperationsCleanupScheduler,
    FailedOperationsCleanupProcessor,
  ],
})
export class SystemModule {}
