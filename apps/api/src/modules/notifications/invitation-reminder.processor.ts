import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { getDb, teamInvitations, organizations } from '@tinyops/db';
import { eq, and, gt, lt } from 'drizzle-orm';
import { NotificationsService } from './notifications.service';
import { ProcessorHeartbeatService } from './processor-heartbeat.service';
import { logger } from '../../common/logger';
import { appConfig } from '../../common/app-config';
import { QUEUE_NAMES } from '../../common/queue-config';

@Processor(QUEUE_NAMES.INVITATION_REMINDERS, { concurrency: 1 })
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

    const PAGE_SIZE = 100;
    let lastId: string | null = null;
    let totalProcessed = 0;
    const MAX_INVITATIONS = 5000;

    while (totalProcessed < MAX_INVITATIONS) {
      const conditions = [
        eq(teamInvitations.status, 'pending'),
        gt(teamInvitations.expiresAt, now),
        lt(teamInvitations.expiresAt, twoDaysFromNow),
      ];
      if (lastId) conditions.push(gt(teamInvitations.id, lastId));

      const batch = await db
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
        .where(and(...conditions))
        .orderBy(teamInvitations.id)
        .limit(PAGE_SIZE);

      if (batch.length === 0) break;

      const SEND_BATCH_SIZE = 10;
      for (let i = 0; i < batch.length; i += SEND_BATCH_SIZE) {
        const sendBatch = batch.slice(i, i + SEND_BATCH_SIZE);
        await Promise.allSettled(sendBatch.map((inv) => this.sendReminder(inv, now, frontendUrl)));
      }

      lastId = batch[batch.length - 1].id;
      totalProcessed += batch.length;
      if (batch.length < PAGE_SIZE) break;
    }

    if (totalProcessed >= MAX_INVITATIONS) {
      logger.warn({ totalProcessed }, 'Invitation reminder hit MAX_INVITATIONS cap');
    }

    logger.info({ count: totalProcessed }, 'Invitation reminder check complete');
    await this.heartbeat.beat(QUEUE_NAMES.INVITATION_REMINDERS);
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
