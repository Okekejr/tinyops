import { Module, forwardRef } from '@nestjs/common';
import { WebhookController } from './webhook.controller';
import { WebhookService } from './webhook.service';
import { WebhookDeliveriesService } from './webhook-deliveries.service';
import { WebhookRateLimiter } from './webhook-rate-limiter';
import { RulesModule } from '../rules/rules.module';
import { ExecutionsModule } from '../executions/executions.module';

@Module({
  imports: [forwardRef(() => RulesModule), ExecutionsModule],
  controllers: [WebhookController],
  providers: [WebhookService, WebhookDeliveriesService, WebhookRateLimiter],
  exports: [WebhookService, WebhookDeliveriesService, WebhookRateLimiter],
})
export class WebhookModule {}
