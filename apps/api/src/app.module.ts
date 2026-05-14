import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { BullModule } from '@nestjs/bullmq';
import { AuthModule } from './modules/auth/auth.module';
import { RulesModule } from './modules/rules/rules.module';
import { EngineModule } from './modules/engine/engine.module';
import { ExecutionsModule } from './modules/executions/executions.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { SchedulerModule } from './modules/scheduler/scheduler.module';
import { IntegrationsModule } from './modules/integrations/integrations.module';
import { BillingModule } from './modules/billing/billing.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { PrHealthModule } from './modules/pr-health/pr-health.module';
import { PacksModule } from './modules/packs/packs.module';
import { WebhookModule } from './modules/webhooks/webhook.module';
import { SchedulesModule } from './modules/schedules/schedules.module';
import { PoliciesModule } from './modules/policies/policies.module';
import { TeamModule } from './modules/team/team.module';
import { ApprovalsModule } from './modules/approvals/approvals.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { ResendWebhookModule } from './modules/resend-webhook/resend-webhook.module';
import { DeploySafetyModule } from './modules/deploy-safety/deploy-safety.module';
import { SystemModule } from './modules/system/system.module';
import { ExportModule } from './modules/export/export.module';
import { AccountModule } from './modules/account/account.module';
import { DeletionModule } from './modules/deletion/deletion.module';
import { SuggestionsModule } from './modules/suggestions/suggestions.module';
import { ApiKeysModule } from './modules/api-keys/api-keys.module';
import { McpModule } from './modules/mcp/mcp.module';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { RedisModule } from './redis.module';
import { AuditModule } from './common/interceptors/audit.module';
import { FailedOperationsModule } from './modules/system/failed-operations.module';
import { StorageModule } from './common/services/storage.module';
import { HealthController } from './health.controller';
import { JwtGuard } from './modules/auth/guards/jwt.guard';
import { DeletionStatusGuard } from './modules/auth/guards/deletion-status.guard';
import { OrgDeletionStatusGuard } from './modules/auth/guards/org-deletion-status.guard';
import { MemoryPressureService } from './common/memory-pressure.service';

@Module({
  imports: [
    EventEmitterModule.forRoot(),
    ScheduleModule.forRoot(),
    RedisModule,
    BullModule.forRoot({
      connection: {
        host: process.env.REDIS_URL
          ? new URL(process.env.REDIS_URL).hostname
          : 'localhost',
        port: process.env.REDIS_URL
          ? parseInt(new URL(process.env.REDIS_URL).port || '6379', 10)
          : 6379,
        password: process.env.REDIS_URL
          ? new URL(process.env.REDIS_URL).password || undefined
          : undefined,
        maxRetriesPerRequest: null,
      },
    }),
    AuditModule,
    FailedOperationsModule,
    StorageModule,
    AuthModule,
    RulesModule,
    EngineModule,
    ExecutionsModule,
    OrganizationsModule,
    SchedulerModule,
    IntegrationsModule,
    BillingModule,
    AnalyticsModule,
    PrHealthModule,
    PacksModule,
    WebhookModule,
    SchedulesModule,
    PoliciesModule,
    TeamModule,
    ApprovalsModule,
    NotificationsModule,
    ResendWebhookModule,
    DeploySafetyModule,
    SystemModule,
    ExportModule,
    AccountModule,
    DeletionModule,
    SuggestionsModule,
    ApiKeysModule,
    McpModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: JwtGuard },
    { provide: APP_GUARD, useClass: DeletionStatusGuard },
    { provide: APP_GUARD, useClass: OrgDeletionStatusGuard },
    MemoryPressureService,
  ],
})
export class AppModule {}
