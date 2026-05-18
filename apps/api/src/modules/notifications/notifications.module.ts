import { Module, forwardRef } from '@nestjs/common';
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
import { GapAlertListener } from './gap-alert.listener';
import { UsageLimitScheduler } from './usage-limit.scheduler';
import { UsageLimitProcessor } from './usage-limit.processor';
import { InvitationReminderScheduler } from './invitation-reminder.scheduler';
import { InvitationReminderProcessor } from './invitation-reminder.processor';
import { AuditWriterService } from '../../common/services/audit-writer.service';
import { ProcessorHeartbeatService } from './processor-heartbeat.service';
import { SystemEventListener } from './system-event.listener';
import { IntegrationsModule } from '../integrations/integrations.module';
import { QUEUE_NAMES } from '../../common/queue-config';

@Module({
  imports: [
    forwardRef(() => IntegrationsModule),
    BullModule.registerQueue(
      { name: QUEUE_NAMES.EMAIL_DELIVERY },
      { name: QUEUE_NAMES.DIGEST },
      { name: QUEUE_NAMES.NOTIFICATION_TRIGGERS },
      { name: QUEUE_NAMES.PAYMENT_FAILURE_EMAILS },
      { name: QUEUE_NAMES.USAGE_LIMIT },
      { name: QUEUE_NAMES.INVITATION_REMINDERS },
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
    GapAlertListener,
    UsageLimitScheduler,
    UsageLimitProcessor,
    InvitationReminderScheduler,
    InvitationReminderProcessor,
    AuditWriterService,
    ProcessorHeartbeatService,
    SystemEventListener,
  ],
  exports: [NotificationsService, RecipientResolver, EmailQueueService, SuppressionService, ProcessorHeartbeatService, SystemEventListener],
})
export class NotificationsModule {}
