import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { getDb, organizations, users, failedAuditEvents, deletionRequests } from '@tinyops/db';
import { eq, and, lte } from 'drizzle-orm';
import { EmailQueueService } from '../notifications/email-queue.service';
import { appConfig } from '../../common/app-config';
import { logger as rootLogger } from '../../common/logger';

const log = rootLogger.child({ service: 'DeletionPurgeProcessor' });

interface PurgeResult {
  orgsDeleted: number;
  usersDeleted: number;
  errors: Array<{ type: string; id: string; error: string }>;
}

@Processor('deletion-purge', { concurrency: 1, lockDuration: 300_000 })
export class DeletionPurgeProcessor extends WorkerHost {
  constructor(private readonly emailQueue: EmailQueueService) {
    super();
  }

  async process(_job: Job): Promise<PurgeResult> {
    const db = getDb();
    const results: PurgeResult = { orgsDeleted: 0, usersDeleted: 0, errors: [] };
    const now = new Date();

    const expiredOrgs = await db
      .select()
      .from(organizations)
      .where(and(
        eq(organizations.deletionStatus, 'pending_deletion'),
        lte(organizations.deletionScheduledFor, now),
      ));

    for (const org of expiredOrgs) {
      try {
        await this.purgeOrganization(org);
        results.orgsDeleted++;
        log.info({ orgId: org.id, orgName: org.name }, 'Organization purged');
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        results.errors.push({ type: 'org', id: org.id, error: message });
        log.error({ orgId: org.id, err }, 'Failed to purge organization');
      }
    }

    const expiredUsers = await db
      .select()
      .from(users)
      .where(and(
        eq(users.deletionStatus, 'pending_deletion'),
        lte(users.deletionScheduledFor, now),
      ));

    for (const user of expiredUsers) {
      try {
        await this.purgeUser(user);
        results.usersDeleted++;
        log.info({ userId: user.id }, 'User account purged');
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        results.errors.push({ type: 'user', id: user.id, error: message });
        log.error({ userId: user.id, err }, 'Failed to purge user');
      }
    }

    log.info(results, 'Deletion purge completed');
    return results;
  }

  private async purgeOrganization(org: typeof organizations.$inferSelect) {
    const db = getDb();

    await db.delete(failedAuditEvents).where(eq(failedAuditEvents.orgId, org.id));

    await db.update(deletionRequests).set({
      status: 'completed',
      completedAt: new Date(),
    }).where(and(
      eq(deletionRequests.entityId, org.id),
      eq(deletionRequests.entityType, 'organization'),
      eq(deletionRequests.status, 'pending'),
    ));

    const [owner] = await db
      .select({ email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, org.ownerId))
      .limit(1);

    await db.delete(organizations).where(eq(organizations.id, org.id));

    if (owner) {
      this.emailQueue.queueEmail({
        to: owner.email,
        subject: `Your organization "${org.name}" has been permanently deleted`,
        templateId: 'org-deletion-complete',
        data: { orgName: org.name, ownerName: owner.name ?? owner.email.split('@')[0] },
        notificationId: null,
      }).catch((error) =>
        log.error({ error, orgId: org.id }, 'Failed to send org-deletion-complete email'),
      );
    }
  }

  private async purgeUser(user: typeof users.$inferSelect) {
    const db = getDb();

    const ownedOrgs = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.ownerId, user.id));

    if (ownedOrgs.length > 0) {
      throw new Error(`Cannot purge user ${user.id}: still owns ${ownedOrgs.length} org(s)`);
    }

    await db.update(deletionRequests).set({
      status: 'completed',
      completedAt: new Date(),
    }).where(and(
      eq(deletionRequests.entityId, user.id),
      eq(deletionRequests.entityType, 'user'),
      eq(deletionRequests.status, 'pending'),
    ));

    const appUrl = appConfig.frontendUrl;
    const userEmail = user.email;
    const requestDate = user.deletionRequestedAt
      ? new Date(user.deletionRequestedAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
      : 'Unknown';

    await db.delete(users).where(eq(users.id, user.id));

    await this.emailQueue.queueEmail({
      to: userEmail,
      subject: 'Your TinyOps account has been deleted',
      templateId: 'account-deletion-complete',
      data: { email: userEmail, requestDate, appUrl },
      notificationId: null,
    });
  }
}
