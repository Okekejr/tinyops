import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PoliciesController } from './policies.controller';
import { PolicyWebhookController } from './policy-webhook.controller';
import { PolicyWebhookSettingsController } from './policy-webhook-settings.controller';
import { ViolationsController } from './violations.controller';
import { OverridesController } from './overrides.controller';
import { PoliciesService } from './policies.service';
import { EnforcementService } from './enforcement.service';
import { OverridesService } from './overrides.service';
import { PolicyWebhookService } from './policy-webhook.service';
import { PolicyEvaluationQueueService } from './policy-evaluation-queue.service';
import { PolicyEvaluationProcessor } from './policy-evaluation.processor';
import { PolicyWebhookRetentionScheduler } from './policy-webhook-retention.scheduler';
import { PolicyWebhookRetentionProcessor } from './policy-webhook-retention.processor';
import { OverrideExpiryScheduler } from './override-expiry.scheduler';
import { IntegrationsModule } from '../integrations/integrations.module';
import { EngineModule } from '../engine/engine.module';

@Module({
  imports: [
    IntegrationsModule,
    EngineModule,
    BullModule.registerQueue(
      { name: 'policy-evaluations' },
      { name: 'notification-triggers' },
      { name: 'policy-webhook-retention' },
    ),
  ],
  controllers: [PoliciesController, PolicyWebhookController, PolicyWebhookSettingsController, ViolationsController, OverridesController],
  providers: [
    PoliciesService,
    EnforcementService,
    OverridesService,
    PolicyWebhookService,
    PolicyEvaluationQueueService,
    PolicyEvaluationProcessor,
    PolicyWebhookRetentionScheduler,
    PolicyWebhookRetentionProcessor,
    OverrideExpiryScheduler,
  ],
  exports: [PoliciesService, EnforcementService, OverridesService, PolicyWebhookService, PolicyEvaluationQueueService],
})
export class PoliciesModule {}
