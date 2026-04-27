import { Module } from '@nestjs/common';
import { ConditionService } from './condition.service';
import { ActionService } from './action.service';
import { ExecutionGuardService } from './execution-guard.service';
import { ScheduleGuardService } from './schedule-guard.service';
import { ExecutorService } from './executor.service';
import { ExecutionsModule } from '../executions/executions.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { SchedulesModule } from '../schedules/schedules.module';

@Module({
  imports: [ExecutionsModule, OrganizationsModule, SchedulesModule],
  providers: [ConditionService, ActionService, ExecutionGuardService, ScheduleGuardService, ExecutorService],
  exports: [ConditionService, ActionService, ExecutionGuardService, ScheduleGuardService, ExecutorService],
})
export class EngineModule {}
