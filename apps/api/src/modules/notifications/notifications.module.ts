import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { NotificationsController } from './notifications.controller';
import { UnsubscribeController } from './unsubscribe.controller';
import { NotificationsService } from './notifications.service';
import { RecipientResolver } from './recipient-resolver';
import { SuppressionService } from './suppression.service';
import { EmailQueueService } from './email-queue.service';
import { EmailProcessor } from './email.processor';
import { DigestProcessor } from './digest.processor';
import { PaymentFailureProcessor } from './payment-failure.processor';
import { NotificationTriggerProcessor } from './notification-trigger.processor';
import { DigestScheduler } from './digest-scheduler';
import { SystemAlertListener } from './system-alert.listener';

@Module({
  imports: [
    BullModule.registerQueue(
      { name: 'email-delivery' },
      { name: 'digest' },
      { name: 'notification-triggers' },
      { name: 'payment-failure-emails' },
    ),
  ],
  controllers: [NotificationsController, UnsubscribeController],
  providers: [
    NotificationsService,
    RecipientResolver,
    SuppressionService,
    EmailQueueService,
    EmailProcessor,
    DigestProcessor,
    PaymentFailureProcessor,
    NotificationTriggerProcessor,
    DigestScheduler,
    SystemAlertListener,
  ],
  exports: [NotificationsService, RecipientResolver, EmailQueueService],
})
export class NotificationsModule {}
