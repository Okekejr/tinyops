import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { AuthController } from './auth.controller';
import { AuditModule } from '../../common/interceptors/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SecurityAlertService } from './security-alert.service';
import { SessionService } from './session.service';
import { RevocationStoreService } from './revocation-store.service';
import { SessionCleanupScheduler } from './session-cleanup.scheduler';
import { SessionCleanupProcessor } from './session-cleanup.processor';
import { JwtGuard } from './guards/jwt.guard';
import { OrgGuard } from './guards/org.guard';
import { RolesGuard } from './guards/roles.guard';
import { RoleFreshnessGuard } from './guards/role-freshness.guard';
import { QUEUE_NAMES } from '../../common/queue-config';

@Global()
@Module({
  imports: [AuditModule, NotificationsModule, BullModule.registerQueue({ name: QUEUE_NAMES.SESSION_CLEANUP })],
  controllers: [AuthController],
  providers: [JwtGuard, OrgGuard, RolesGuard, RoleFreshnessGuard, SecurityAlertService, SessionService, RevocationStoreService, SessionCleanupScheduler, SessionCleanupProcessor],
  exports: [JwtGuard, OrgGuard, RolesGuard, RoleFreshnessGuard, SecurityAlertService, SessionService, RevocationStoreService],
})
export class AuthModule {}
