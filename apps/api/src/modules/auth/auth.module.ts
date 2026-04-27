import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { JwtGuard } from './guards/jwt.guard';
import { OrgGuard } from './guards/org.guard';
import { RolesGuard } from './guards/roles.guard';
import { RoleFreshnessGuard } from './guards/role-freshness.guard';

@Module({
  controllers: [AuthController],
  providers: [JwtGuard, OrgGuard, RolesGuard, RoleFreshnessGuard],
  exports: [JwtGuard, OrgGuard, RolesGuard, RoleFreshnessGuard],
})
export class AuthModule {}
