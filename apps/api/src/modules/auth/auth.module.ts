import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuditModule } from '../../common/interceptors/audit.module';
import { SecurityAlertService } from './security-alert.service';
import { SessionService } from './session.service';
import { JwtGuard } from './guards/jwt.guard';
import { OrgGuard } from './guards/org.guard';
import { RolesGuard } from './guards/roles.guard';
import { RoleFreshnessGuard } from './guards/role-freshness.guard';

@Module({
  imports: [AuditModule],
  controllers: [AuthController],
  providers: [JwtGuard, OrgGuard, RolesGuard, RoleFreshnessGuard, SecurityAlertService, SessionService],
  exports: [JwtGuard, OrgGuard, RolesGuard, RoleFreshnessGuard, SecurityAlertService, SessionService],
})
export class AuthModule {}
