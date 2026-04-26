import { Module } from '@nestjs/common';
import { AuthModule } from './modules/auth/auth.module';
import { RulesModule } from './modules/rules/rules.module';
import { EngineModule } from './modules/engine/engine.module';
import { ExecutionsModule } from './modules/executions/executions.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { SchedulerModule } from './modules/scheduler/scheduler.module';
import { IntegrationsModule } from './modules/integrations/integrations.module';
import { BillingModule } from './modules/billing/billing.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { HealthController } from './health.controller';

@Module({
  imports: [
    AuthModule,
    RulesModule,
    EngineModule,
    ExecutionsModule,
    OrganizationsModule,
    SchedulerModule,
    IntegrationsModule,
    BillingModule,
    AnalyticsModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
