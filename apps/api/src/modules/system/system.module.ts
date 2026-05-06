import { Module } from '@nestjs/common';
import { SystemHealthController } from './system-health.controller';
import { SystemHealthService } from './system-health.service';
import { WebhookModule } from '../webhooks/webhook.module';
import { PoliciesModule } from '../policies/policies.module';

@Module({
  imports: [WebhookModule, PoliciesModule],
  controllers: [SystemHealthController],
  providers: [SystemHealthService],
})
export class SystemModule {}
