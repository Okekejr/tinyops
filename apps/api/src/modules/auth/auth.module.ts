import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { JwtGuard } from './guards/jwt.guard';
import { OrgGuard } from './guards/org.guard';

@Module({
  controllers: [AuthController],
  providers: [JwtGuard, OrgGuard],
  exports: [JwtGuard, OrgGuard],
})
export class AuthModule {}
