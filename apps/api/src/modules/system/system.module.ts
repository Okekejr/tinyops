import { Module } from '@nestjs/common';
import { SystemHealthController } from './system-health.controller';
import { WebhookModule } from '../webhooks/webhook.module';

@Module({
  imports: [WebhookModule],
  controllers: [SystemHealthController],
})
export class SystemModule {}
