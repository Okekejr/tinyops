import { Module } from '@nestjs/common';
import { PoliciesController } from './policies.controller';
import { PolicyWebhookController } from './policy-webhook.controller';
import { ViolationsController } from './violations.controller';
import { OverridesController } from './overrides.controller';
import { PoliciesService } from './policies.service';
import { EnforcementService } from './enforcement.service';
import { OverridesService } from './overrides.service';
import { IntegrationsModule } from '../integrations/integrations.module';
import { EngineModule } from '../engine/engine.module';

@Module({
  imports: [IntegrationsModule, EngineModule],
  controllers: [PoliciesController, PolicyWebhookController, ViolationsController, OverridesController],
  providers: [PoliciesService, EnforcementService, OverridesService],
  exports: [PoliciesService, EnforcementService, OverridesService],
})
export class PoliciesModule {}
