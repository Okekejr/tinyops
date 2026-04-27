import { Module } from '@nestjs/common';
import { RulesController } from './rules.controller';
import { RulesService } from './rules.service';
import { RuleParserService } from './rule-parser.service';
import { RuleValidatorService } from './rule-validator.service';
import { SchedulerModule } from '../scheduler/scheduler.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { EngineModule } from '../engine/engine.module';
import { ExecutionsModule } from '../executions/executions.module';

@Module({
  imports: [SchedulerModule, OrganizationsModule, IntegrationsModule, EngineModule, ExecutionsModule],
  controllers: [RulesController],
  providers: [RulesService, RuleParserService, RuleValidatorService],
  exports: [RulesService, RuleParserService],
})
export class RulesModule {}
