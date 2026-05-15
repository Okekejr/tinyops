import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { StripeWebhookService } from './stripe-webhook.service';
import { StripeWebhookProcessor } from './stripe-webhook.processor';
import { BillingReconciliationCron } from './billing-reconciliation.cron';
import { DunningVerificationCron } from './dunning-verification.cron';
import { NotificationsModule } from '../notifications/notifications.module';
import { WebhookModule } from '../webhooks/webhook.module';
import { RulesModule } from '../rules/rules.module';
import { QUEUE_NAMES } from '../../common/queue-config';

@Module({
  imports: [
    BullModule.registerQueue({ name: QUEUE_NAMES.PAYMENT_FAILURE_EMAILS }),
    BullModule.registerQueue({ name: QUEUE_NAMES.STRIPE_WEBHOOKS }),
    NotificationsModule,
    WebhookModule,
    forwardRef(() => RulesModule),
  ],
  controllers: [BillingController],
  providers: [BillingService, StripeWebhookService, StripeWebhookProcessor, BillingReconciliationCron, DunningVerificationCron],
  exports: [BillingService],
})
export class BillingModule {}
