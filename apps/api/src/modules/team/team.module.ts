import { Module } from '@nestjs/common';
import { TeamController, AuditLogController } from './team.controller';
import { TransferUndoController } from './transfer-undo.controller';
import { TeamService } from './team.service';
import { AuthModule } from '../auth/auth.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { BillingModule } from '../billing/billing.module';

@Module({
  imports: [AuthModule, OrganizationsModule, NotificationsModule, BillingModule],
  controllers: [TeamController, AuditLogController, TransferUndoController],
  providers: [TeamService],
  exports: [TeamService],
})
export class TeamModule {}
