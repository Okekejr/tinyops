import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { RulesController } from './rules.controller';
import { RulesService } from './rules.service';
import { RuleParserService } from './rule-parser.service';
import { RuleValidatorService } from './rule-validator.service';
import { SchedulerRetryProcessor } from './scheduler-retry.processor';
import { SchedulerModule } from '../scheduler/scheduler.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { EngineModule } from '../engine/engine.module';
import { ExecutionsModule } from '../executions/executions.module';
import { WebhookModule } from '../webhooks/webhook.module';
import { QUEUE_NAMES } from '../../common/queue-config';

@Module({
  imports: [
    BullModule.registerQueue(
      { name: QUEUE_NAMES.NOTIFICATION_TRIGGERS },
      { name: QUEUE_NAMES.SCHEDULER_RETRIES },
    ),
    SchedulerModule, OrganizationsModule, IntegrationsModule, EngineModule, ExecutionsModule, forwardRef(() => WebhookModule),
  ],
  controllers: [RulesController],
  providers: [RulesService, RuleParserService, RuleValidatorService, SchedulerRetryProcessor],
  exports: [RulesService, RuleParserService],
})
export class RulesModule {}
