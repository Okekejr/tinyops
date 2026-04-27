import { Module } from '@nestjs/common';
import { TeamController, AuditLogController } from './team.controller';
import { TeamService } from './team.service';
import { AuthModule } from '../auth/auth.module';
import { OrganizationsModule } from '../organizations/organizations.module';

@Module({
  imports: [AuthModule, OrganizationsModule],
  controllers: [TeamController, AuditLogController],
  providers: [TeamService],
  exports: [TeamService],
})
export class TeamModule {}
