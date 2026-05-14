import { Module } from '@nestjs/common';
import { ResendWebhookController } from './resend-webhook.controller';
import { ResendWebhookService } from './resend-webhook.service';
import { ResendWebhookThrottleGuard } from '../../common/guards/resend-webhook-throttle.guard';

@Module({
  controllers: [ResendWebhookController],
  providers: [ResendWebhookService, ResendWebhookThrottleGuard],
})
export class ResendWebhookModule {}
