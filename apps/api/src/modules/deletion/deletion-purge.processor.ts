import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { getDb, organizations, users, failedAuditEvents, deletionRequests } from '@tinyops/db';
import { eq, and, lte, sql } from 'drizzle-orm';
import { EmailQueueService } from '../notifications/email-queue.service';
import { StorageService } from '../../common/services/storage.service';
import { appConfig } from '../../common/app-config';
import { logger as rootLogger } from '../../common/logger';

const log = rootLogger.child({ service: 'DeletionPurgeProcessor' });

interface PurgeResult {
  orgsDeleted: number;
  usersDeleted: number;
  storageObjectsDeleted: number;
  storageErrors: number;
  errors: Array<{ type: string; id: string; error: string }>;
}

@Processor('deletion-purge', { concurrency: 1, lockDuration: 300_000 })
export class DeletionPurgeProcessor extends WorkerHost {
  constructor(
    private readonly emailQueue: EmailQueueService,
    private readonly storage: StorageService,
  ) {
    super();
  }

  async process(_job: Job): Promise<PurgeResult> {
    const db = getDb();
    const results: PurgeResult = { orgsDeleted: 0, usersDeleted: 0, storageObjectsDeleted: 0, storageErrors: 0, errors: [] };
    const now = new Date();

    const expiredOrgs = await db
      .select({
        organizations: {
          id: organizations.id,
          name: organizations.name,
          deletionRequestedAt: organizations.deletionRequestedAt,
          deletionStatus: organizations.deletionStatus,
        },
        users: {
          email: users.email,
          name: users.name,
        },
      })
      .from(organizations)
      .leftJoin(users, eq(organizations.ownerId, users.id))
      .where(and(
        eq(organizations.deletionStatus, 'pending_deletion'),
        lte(organizations.deletionScheduledFor, now),
      ))
      .limit(100);

    for (const row of expiredOrgs) {
      const org = row.organizations;
      const ownerEmail = row.users?.email;
      const ownerName = row.users?.name;
      try {
        const purged = await this.purgeOrganization(org);
        if (purged) {
          results.orgsDeleted++;
          const storageResult = await this.cleanupOrgStorage(org.id);
          results.storageObjectsDeleted += storageResult.deleted;
          results.storageErrors += storageResult.errors;
          try {
            await this.sendOrgDeletionCompleteEmail(org, ownerEmail, ownerName);
          } catch (emailErr) {
            log.error({ orgId: org.id, err: emailErr }, 'Failed to queue org deletion receipt email');
          }
          log.info({ orgId: org.id, orgName: org.name }, 'Organization purged');
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        results.errors.push({ type: 'org', id: org.id, error: message });
        log.error({ orgId: org.id, err }, 'Failed to purge organization');
      }
    }

    const expiredUsers = await db
      .select({ id: users.id, email: users.email, deletionRequestedAt: users.deletionRequestedAt })
      .from(users)
      .where(and(
        eq(users.deletionStatus, 'pending_deletion'),
        lte(users.deletionScheduledFor, now),
      ))
      .limit(100);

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

  private async purgeOrganization(org: { id: string; name: string; deletionStatus: string }): Promise<boolean> {
    const db = getDb();
    let purged = false;

    await db.transaction(async (tx) => {
      const [locked] = await tx.execute(
        sql`SELECT deletion_status FROM organizations WHERE id = ${org.id} FOR UPDATE LIMIT 1`,
      );

      if (!locked || locked.deletion_status !== 'pending_deletion') {
        log.info({ orgId: org.id }, 'Org no longer pending deletion — skipping purge');
        return;
      }

      await tx.delete(failedAuditEvents).where(eq(failedAuditEvents.orgId, org.id));

      await tx.update(deletionRequests).set({
        status: 'completed',
        completedAt: new Date(),
      }).where(and(
        eq(deletionRequests.entityId, org.id),
        eq(deletionRequests.entityType, 'organization'),
        eq(deletionRequests.status, 'pending'),
      ));

      await tx.delete(organizations).where(eq(organizations.id, org.id));
      purged = true;
    });

    return purged;
  }

  private async purgeUser(user: { id: string; email: string; deletionRequestedAt: Date | null }) {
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

    try {
      await this.emailQueue.queueEmail({
        to: userEmail,
        subject: 'Your TinyOps account has been deleted',
        templateId: 'account-deletion-complete',
        data: { email: userEmail, requestDate, appUrl },
        notificationId: null,
      });
    } catch (emailErr) {
      log.warn({ err: emailErr, userId: user.id }, 'Deletion confirmation email failed — user IS deleted');
    }
  }

  private async cleanupOrgStorage(orgId: string): Promise<{ deleted: number; errors: number }> {
    if (!this.storage.isConfigured()) {
      return { deleted: 0, errors: 0 };
    }

    const prefixes = [`avatars/${orgId}/`, `exports/${orgId}/`];
    let totalDeleted = 0;
    let totalErrors = 0;

    for (const prefix of prefixes) {
      let prefixDeleted = 0;
      let prefixErrors = 0;
      try {
        const keys = await this.storage.listObjects(prefix);
        for (const key of keys) {
          try {
            await this.storage.deleteObject(key);
            prefixDeleted++;
          } catch (err) {
            prefixErrors++;
            log.error({ key, orgId, err }, 'Failed to delete storage object');
          }
        }
        if (keys.length > 0) {
          log.info(
            { prefix, attempted: keys.length, succeeded: prefixDeleted, failed: prefixErrors, orgId },
            'Storage cleanup completed for prefix',
          );
        }
      } catch (err) {
        prefixErrors++;
        log.error({ prefix, orgId, err }, 'Failed to list storage objects');
      }
      totalDeleted += prefixDeleted;
      totalErrors += prefixErrors;
    }

    return { deleted: totalDeleted, errors: totalErrors };
  }

  private async sendOrgDeletionCompleteEmail(
    org: { id: string; name: string; deletionRequestedAt: Date | null },
    ownerEmail: string | null | undefined,
    ownerName: string | null | undefined,
  ): Promise<void> {
    const recipientEmail = ownerEmail ?? null;

    if (!recipientEmail) {
      log.warn({ orgId: org.id }, 'No email address found for org deletion receipt — skipping');
      return;
    }

    const requestDate = org.deletionRequestedAt
      ? new Date(org.deletionRequestedAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
      : 'Unknown';
    const completionDate = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

    await this.emailQueue.queueEmail({
      to: recipientEmail,
      subject: `"${org.name}" has been permanently deleted`,
      templateId: 'org-deletion-complete',
      data: {
        orgName: org.name,
        recipientName: ownerName ?? 'there',
        requestDate,
        completionDate,
        referenceId: `DEL-${org.id.slice(0, 8)}`,
        appUrl: appConfig.frontendUrl,
      },
      notificationId: null,
    });
  }
}
