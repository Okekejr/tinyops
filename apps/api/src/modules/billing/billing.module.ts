import { Module } from '@nestjs/common';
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

@Module({
  imports: [
    BullModule.registerQueue({ name: 'payment-failure-emails' }),
    BullModule.registerQueue({ name: 'stripe-webhooks' }),
    NotificationsModule,
    WebhookModule,
    RulesModule,
  ],
  controllers: [BillingController],
  providers: [BillingService, StripeWebhookService, StripeWebhookProcessor, BillingReconciliationCron, DunningVerificationCron],
  exports: [BillingService],
})
export class BillingModule {}
