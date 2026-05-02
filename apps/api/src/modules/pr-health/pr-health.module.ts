import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { PrHealthController } from './pr-health.controller';
import { PrHealthService } from './pr-health.service';
import { PrHealthSlackService } from './pr-health-slack.service';
import { PrHealthDigestService } from './pr-health-digest.service';
import { PrHealthRecoveryProcessor } from './pr-health-recovery.processor';
import { PrHealthRecoveryScheduler } from './pr-health-recovery.scheduler';
import { IntegrationsModule } from '../integrations/integrations.module';
import { RulesModule } from '../rules/rules.module';
import { OrganizationsModule } from '../organizations/organizations.module';

@Module({
  imports: [
    IntegrationsModule,
    RulesModule,
    OrganizationsModule,
    EventEmitterModule,
    BullModule.registerQueue({ name: 'pr-health-recovery' }),
  ],
  controllers: [PrHealthController],
  providers: [
    PrHealthService,
    PrHealthSlackService,
    PrHealthDigestService,
    PrHealthRecoveryProcessor,
    PrHealthRecoveryScheduler,
  ],
  exports: [PrHealthService, PrHealthSlackService, PrHealthDigestService],
})
export class PrHealthModule {}
