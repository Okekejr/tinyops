import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DeploySafetyController } from './deploy-safety.controller';
import { DeploySafetyService } from './deploy-safety.service';
import { DeployHealthCheckProcessor } from './deploy-health-check.processor';
import { HealthCheckService } from './health-check.service';
import { PacksModule } from '../packs/packs.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AuditWriterService } from '../../common/services/audit-writer.service';
import { QUEUE_NAMES } from '../../common/queue-config';

@Module({
  imports: [
    BullModule.registerQueue({ name: QUEUE_NAMES.DEPLOY_HEALTH_CHECKS }),
    PacksModule,
    IntegrationsModule,
    forwardRef(() => NotificationsModule),
  ],
  controllers: [DeploySafetyController],
  providers: [
    DeploySafetyService,
    DeployHealthCheckProcessor,
    HealthCheckService,
    AuditWriterService,
  ],
  exports: [DeploySafetyService, HealthCheckService],
})
export class DeploySafetyModule {}
