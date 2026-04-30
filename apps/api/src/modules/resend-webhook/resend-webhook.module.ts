import { Module } from '@nestjs/common';
import { ResendWebhookController } from './resend-webhook.controller';
import { ResendWebhookService } from './resend-webhook.service';

@Module({
  controllers: [ResendWebhookController],
  providers: [ResendWebhookService],
})
export class ResendWebhookModule {}
