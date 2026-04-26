import { Module } from '@nestjs/common';
import { ConditionService } from './condition.service';
import { ActionService } from './action.service';
import { ExecutionGuardService } from './execution-guard.service';
import { ExecutorService } from './executor.service';
import { ExecutionsModule } from '../executions/executions.module';
import { OrganizationsModule } from '../organizations/organizations.module';

@Module({
  imports: [ExecutionsModule, OrganizationsModule],
  providers: [ConditionService, ActionService, ExecutionGuardService, ExecutorService],
  exports: [ConditionService, ActionService, ExecutionGuardService, ExecutorService],
})
export class EngineModule {}
