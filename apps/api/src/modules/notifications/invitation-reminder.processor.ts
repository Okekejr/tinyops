import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { getDb, teamInvitations, organizations } from '@tinyops/db';
import { eq, and, gt, lt } from 'drizzle-orm';
import { NotificationsService } from './notifications.service';
import { ProcessorHeartbeatService } from './processor-heartbeat.service';
import { logger } from '../../common/logger';
import { appConfig } from '../../common/app-config';

@Processor('invitation-reminders', { concurrency: 1 })
export class InvitationReminderProcessor extends WorkerHost {
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly heartbeat: ProcessorHeartbeatService,
  ) {
    super();
  }

  async process(_job: Job): Promise<void> {
    const db = getDb();
    const now = new Date();
    const twoDaysFromNow = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000);
    const frontendUrl = appConfig.frontendUrl;

    const expiring = await db
      .select({
        id: teamInvitations.id,
        email: teamInvitations.email,
        role: teamInvitations.role,
        token: teamInvitations.token,
        expiresAt: teamInvitations.expiresAt,
        orgId: teamInvitations.orgId,
        orgName: organizations.name,
      })
      .from(teamInvitations)
      .innerJoin(organizations, eq(teamInvitations.orgId, organizations.id))
      .where(
        and(
          eq(teamInvitations.status, 'pending'),
          gt(teamInvitations.expiresAt, now),
          lt(teamInvitations.expiresAt, twoDaysFromNow),
        ),
      );

    const BATCH_SIZE = 10;
    for (let i = 0; i < expiring.length; i += BATCH_SIZE) {
      const batch = expiring.slice(i, i + BATCH_SIZE);
      await Promise.allSettled(batch.map((inv) => this.sendReminder(inv, now, frontendUrl)));
    }

    logger.info({ count: expiring.length }, 'Invitation reminder check complete');
    await this.heartbeat.beat('invitation-reminders');
  }

  private async sendReminder(
    inv: { id: string; email: string; role: string; token: string; expiresAt: Date; orgId: string; orgName: string },
    now: Date,
    frontendUrl: string,
  ) {
    const daysLeft = Math.ceil(
      (new Date(inv.expiresAt).getTime() - now.getTime()) / (24 * 60 * 60 * 1000),
    );

    await this.notificationsService.notify({
      orgId: inv.orgId,
      category: 'team_updates',
      title: `Invitation expiring: ${inv.orgName}`,
      body: `Your invitation to join ${inv.orgName} expires in ${daysLeft} day${daysLeft !== 1 ? 's' : ''}.`,
      actionUrl: `${frontendUrl}/invite/${inv.token}`,
      resourceType: 'invitation',
      resourceId: inv.id,
      severity: 'warning',
      recipients: [{ userId: null, email: inv.email, role: 'invitee' }],
      emailTemplateId: 'invitation-reminder',
      emailSubject: `Your invitation to ${inv.orgName} expires soon`,
      emailData: {
        orgName: inv.orgName,
        role: inv.role,
        token: inv.token,
        expiresAt: new Date(inv.expiresAt).toLocaleDateString('en-US', { dateStyle: 'medium' }),
        daysLeft,
        appUrl: frontendUrl,
      },
      suppressionKey: `invitation-reminder:${inv.id}`,
      suppressionWindowMs: 24 * 3_600_000,
    }).catch((err) =>
      logger.warn({ err, invitationId: inv.id }, 'Failed to send invitation reminder'),
    );
  }
}
