import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PoliciesController } from './policies.controller';
import { PolicyWebhookController } from './policy-webhook.controller';
import { PolicyWebhookSettingsController } from './policy-webhook-settings.controller';
import { EnforcementGapController } from './enforcement-gap.controller';
import { ViolationsController } from './violations.controller';
import { OverridesController } from './overrides.controller';
import { PoliciesService } from './policies.service';
import { EnforcementService } from './enforcement.service';
import { EnforcementGapService } from './enforcement-gap.service';
import { OverridesService } from './overrides.service';
import { PolicyWebhookService } from './policy-webhook.service';
import { PolicyEvaluationQueueService } from './policy-evaluation-queue.service';
import { PolicyEvaluationProcessor } from './policy-evaluation.processor';
import { PolicyWebhookRetentionScheduler } from './policy-webhook-retention.scheduler';
import { PolicyWebhookRetentionProcessor } from './policy-webhook-retention.processor';
import { EnforcementGapTracker } from './enforcement-gap-tracker';
import { IntegrationsModule } from '../integrations/integrations.module';
import { EngineModule } from '../engine/engine.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { QUEUE_NAMES } from '../../common/queue-config';

@Module({
  imports: [
    IntegrationsModule,
    EngineModule,
    forwardRef(() => NotificationsModule),
    BullModule.registerQueue(
      { name: QUEUE_NAMES.POLICY_EVALUATIONS },
      { name: QUEUE_NAMES.NOTIFICATION_TRIGGERS },
      { name: QUEUE_NAMES.POLICY_WEBHOOK_RETENTION },
    ),
  ],
  controllers: [EnforcementGapController, PoliciesController, PolicyWebhookController, PolicyWebhookSettingsController, ViolationsController, OverridesController],
  providers: [
    PoliciesService,
    EnforcementService,
    EnforcementGapService,
    OverridesService,
    PolicyWebhookService,
    PolicyEvaluationQueueService,
    PolicyEvaluationProcessor,
    PolicyWebhookRetentionScheduler,
    PolicyWebhookRetentionProcessor,
    EnforcementGapTracker,
  ],
  exports: [PoliciesService, EnforcementService, EnforcementGapService, OverridesService, PolicyWebhookService, PolicyEvaluationQueueService, EnforcementGapTracker],
})
export class PoliciesModule {}
