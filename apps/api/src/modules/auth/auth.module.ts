import { Global, Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuditModule } from '../../common/interceptors/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SecurityAlertService } from './security-alert.service';
import { SessionService } from './session.service';
import { RevocationStoreService } from './revocation-store.service';
import { JwtGuard } from './guards/jwt.guard';
import { OrgGuard } from './guards/org.guard';
import { RolesGuard } from './guards/roles.guard';
import { RoleFreshnessGuard } from './guards/role-freshness.guard';

@Global()
@Module({
  imports: [AuditModule, NotificationsModule],
  controllers: [AuthController],
  providers: [JwtGuard, OrgGuard, RolesGuard, RoleFreshnessGuard, SecurityAlertService, SessionService, RevocationStoreService],
  exports: [JwtGuard, OrgGuard, RolesGuard, RoleFreshnessGuard, SecurityAlertService, SessionService, RevocationStoreService],
})
export class AuthModule {}
