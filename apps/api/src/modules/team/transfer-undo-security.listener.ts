import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { getDb, ownershipTransfers, users, organizations } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { AuditWriterService } from '../../common/services/audit-writer.service';
import { NotificationsService } from '../notifications/notifications.service';
import { appConfig } from '../../common/app-config';
import { logger } from '../../common/logger';

const log = logger.child({ service: 'TransferUndoSecurityListener' });

export interface TransferUndoBruteForceEvent {
  token: string;
  tokenHash: string;
  ip: string;
  attemptCount: number;
  timestamp: Date;
}

@Injectable()
export class TransferUndoSecurityListener {
  constructor(
    private readonly auditWriter: AuditWriterService,
    private readonly notificationsService: NotificationsService,
  ) {}

  @OnEvent('security.transfer_undo_brute_force')
  async handleBruteForce(payload: TransferUndoBruteForceEvent): Promise<void> {
    try {
      const db = getDb();
      const [transfer] = await db
        .select()
        .from(ownershipTransfers)
        .where(eq(ownershipTransfers.undoToken, payload.token))
        .limit(1);

      if (!transfer) {
        log.warn({ tokenHash: payload.tokenHash }, 'Brute force event for unknown transfer');
        return;
      }

      const [org] = await db
        .select({ name: organizations.name })
        .from(organizations)
        .where(eq(organizations.id, transfer.orgId))
        .limit(1);

      const [fromUser] = await db
        .select({ email: users.email, name: users.name })
        .from(users)
        .where(eq(users.id, transfer.fromUserId))
        .limit(1);

      await this.auditWriter.write({
        orgId: transfer.orgId,
        actorId: null,
        action: 'security.rate_limit_exceeded',
        resourceType: 'team',
        resourceId: transfer.id,
        resourceName: null,
        metadata: {
          endpoint: 'transfer-undo',
          ip: payload.ip,
          attemptCount: payload.attemptCount,
          tokenHash: payload.tokenHash,
          severity: 'blocked',
        },
      });

      if (fromUser?.email) {
        const appUrl = appConfig.frontendUrl;
        const orgName = org?.name ?? 'your organization';
        await this.notificationsService.notify({
          orgId: transfer.orgId,
          category: 'security',
          title: 'Suspicious activity blocked on your transfer undo link',
          body: `We blocked ${payload.attemptCount} unauthorized attempts to access the ownership transfer undo link for ${orgName} in the last hour. Your link is safe and the undo window is protected.`,
          actionUrl: `${appUrl}/audit-log?resourceType=team`,
          resourceType: 'team',
          resourceId: transfer.id,
          severity: 'warning',
          recipients: [
            { userId: transfer.fromUserId, email: fromUser.email, role: 'owner', reason: 'owner' },
          ],
          emailTemplateId: 'security-alert',
          emailSubject: `Security alert: Transfer undo link for ${orgName}`,
          emailData: {
            orgName,
            eventSummary: 'Your transfer undo link is safe. Unauthorized attempts were blocked.',
            eventCount: payload.attemptCount,
            timeWindow: 'in the last hour',
            ip: payload.ip,
            auditLogUrl: `${appUrl}/audit-log?resourceType=team`,
            sessionsUrl: `${appUrl}/settings?tab=security`,
            appUrl,
          },
        });
      }

      log.info(
        { orgId: transfer.orgId, tokenHash: payload.tokenHash, attemptCount: payload.attemptCount },
        'Security alert sent for transfer-undo brute force',
      );
    } catch (err) {
      log.error({ err, tokenHash: payload.tokenHash }, 'Failed to handle brute force event');
    }
  }
}
