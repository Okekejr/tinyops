import { Module } from '@nestjs/common';
import { TeamController, AuditLogController } from './team.controller';
import { TransferUndoController } from './transfer-undo.controller';
import { TeamService } from './team.service';
import { TransferUndoThrottleGuard } from '../../common/guards/transfer-undo-throttle.guard';
import { TransferUndoSecurityListener } from './transfer-undo-security.listener';
import { AuthModule } from '../auth/auth.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { BillingModule } from '../billing/billing.module';

@Module({
  imports: [AuthModule, OrganizationsModule, NotificationsModule, BillingModule],
  controllers: [TeamController, AuditLogController, TransferUndoController],
  providers: [TeamService, TransferUndoThrottleGuard, TransferUndoSecurityListener],
  exports: [TeamService],
})
export class TeamModule {}
