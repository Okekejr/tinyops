import { Module, type OnModuleInit } from '@nestjs/common';
import { ConditionService } from './condition.service';
import { ActionService } from './action.service';
import { ExecutionGuardService } from './execution-guard.service';
import { ScheduleGuardService } from './schedule-guard.service';
import { ExecutorService } from './executor.service';
import { ExecutionsModule } from '../executions/executions.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { SchedulesModule } from '../schedules/schedules.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { IntegrationsService } from '../integrations/integrations.service';

@Module({
  imports: [ExecutionsModule, OrganizationsModule, SchedulesModule, IntegrationsModule, NotificationsModule],
  providers: [ConditionService, ActionService, ExecutionGuardService, ScheduleGuardService, ExecutorService],
  exports: [ConditionService, ActionService, ExecutionGuardService, ScheduleGuardService, ExecutorService],
})
export class EngineModule implements OnModuleInit {
  constructor(
    private readonly executorService: ExecutorService,
    private readonly integrationsService: IntegrationsService,
  ) {}

  onModuleInit() {
    this.executorService.setIntegrationBridge(this.integrationsService);
  }
}
