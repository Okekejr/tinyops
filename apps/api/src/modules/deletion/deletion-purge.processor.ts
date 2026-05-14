import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import { Job } from 'bullmq';
import IORedis from 'ioredis';
import { getDb, organizations, users, failedAuditEvents, deletionRequests, ownershipTransfers, dataExports } from '@tinyops/db';
import { eq, and, lte, sql, inArray, or } from 'drizzle-orm';
import { DELETION_REQUEST_STATUS } from '@tinyops/shared';
import { EmailQueueService } from '../notifications/email-queue.service';
import { StorageService } from '../../common/services/storage.service';
import { appConfig } from '../../common/app-config';
import { logger as rootLogger } from '../../common/logger';
import { QUEUE_NAMES } from '../../common/queue-config';
import { parallelBatch } from '../../common/utils/parallel-batch';

const log = rootLogger.child({ service: 'DeletionPurgeProcessor' });

interface PurgeResult {
  orgsDeleted: number;
  usersDeleted: number;
  storageObjectsDeleted: number;
  storageErrors: number;
  errors: Array<{ type: string; id: string; error: string }>;
}

@Processor(QUEUE_NAMES.DELETION_PURGE, { concurrency: 1, lockDuration: 300_000 })
export class DeletionPurgeProcessor extends WorkerHost {
  constructor(
    private readonly emailQueue: EmailQueueService,
    private readonly storage: StorageService,
    @Inject('REDIS') private readonly redis: IORedis | null,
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
            const alreadySent = await this.checkAndSetEmailIdempotency(org.id);
            if (alreadySent) {
              log.info({ orgId: org.id }, 'Deletion email already sent, skipping duplicate');
            } else {
              await this.sendOrgDeletionCompleteEmail(org, ownerEmail, ownerName);
            }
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
        const purged = await this.purgeUser(user);
        if (purged) {
          results.usersDeleted++;
          log.info({ userId: user.id }, 'User account purged');
        } else {
          log.info({ userId: user.id }, 'User purge skipped — no pending request');
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        results.errors.push({ type: 'user', id: user.id, error: message });
        log.error({ userId: user.id, err }, 'Failed to purge user');
      }
    }

    log.info(results, 'Deletion purge completed');

    if (results.errors.length > 0) {
      const summary = results.errors.map(e => `${e.type}:${e.id}`).join(', ');
      throw new Error(`Purge incomplete: ${results.errors.length} failure(s) [${summary}]`);
    }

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
        status: DELETION_REQUEST_STATUS.COMPLETED,
        completedAt: new Date(),
      }).where(and(
        eq(deletionRequests.entityId, org.id),
        eq(deletionRequests.entityType, 'organization'),
        eq(deletionRequests.status, DELETION_REQUEST_STATUS.PENDING),
      ));

      await tx.delete(organizations).where(eq(organizations.id, org.id));
      purged = true;
    });

    return purged;
  }

  private async purgeUser(user: { id: string; email: string; deletionRequestedAt: Date | null }): Promise<boolean> {
    const db = getDb();

    const ownedOrgs = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.ownerId, user.id))
      .limit(1);

    if (ownedOrgs.length > 0) {
      throw new Error(`Cannot purge user ${user.id}: still owns org(s)`);
    }

    const userEmail = user.email;
    const requestDate = user.deletionRequestedAt
      ? new Date(user.deletionRequestedAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
      : 'Unknown';

    let purged = false;

    await db.transaction(async (tx) => {
      const [locked] = await tx.execute(
        sql`SELECT id FROM deletion_requests WHERE entity_id = ${user.id} AND entity_type = 'user' AND status = ${DELETION_REQUEST_STATUS.PENDING} FOR UPDATE LIMIT 1`,
      );

      if (!locked) {
        log.info({ userId: user.id }, 'No pending deletion request for user — skipping purge');
        return;
      }

      await tx.delete(ownershipTransfers).where(
        or(eq(ownershipTransfers.fromUserId, user.id), eq(ownershipTransfers.toUserId, user.id)),
      );
      await tx.delete(dataExports).where(eq(dataExports.requestedBy, user.id));

      await tx.delete(users).where(eq(users.id, user.id));

      await tx.update(deletionRequests).set({
        status: DELETION_REQUEST_STATUS.COMPLETED,
        completedAt: new Date(),
      }).where(and(
        eq(deletionRequests.entityId, user.id),
        eq(deletionRequests.entityType, 'user'),
        eq(deletionRequests.status, DELETION_REQUEST_STATUS.PENDING),
      ));

      purged = true;
    });

    if (!purged) return false;

    try {
      await this.emailQueue.queueEmail({
        to: userEmail,
        subject: 'Your TinyOps account has been deleted',
        templateId: 'account-deletion-complete',
        data: { email: userEmail, requestDate, appUrl: appConfig.frontendUrl },
        notificationId: null,
      });
    } catch (emailErr) {
      log.error({ err: emailErr, userId: user.id }, 'Deletion confirmation email failed — user IS deleted');
    }

    return true;
  }

  private async checkAndSetEmailIdempotency(orgId: string): Promise<boolean> {
    if (!this.redis) return false;
    const key = `deletion:email-sent:${orgId}`;
    const TTL_SECONDS = 7 * 24 * 60 * 60;
    const result = await this.redis.set(key, Date.now().toString(), 'EX', TTL_SECONDS, 'NX');
    return result === null;
  }

  private async cleanupOrgStorage(orgId: string): Promise<{ deleted: number; errors: number }> {
    if (!this.storage.isConfigured()) {
      return { deleted: 0, errors: 0 };
    }

    const prefixes = [`avatars/${orgId}/`, `exports/${orgId}/`];
    let totalDeleted = 0;
    let totalErrors = 0;

    for (const prefix of prefixes) {
      try {
        const keys = await this.storage.listObjects(prefix);
        if (keys.length === 0) continue;

        const result = await parallelBatch({
          items: keys,
          concurrency: appConfig.concurrency.r2Deletion,
          deadlineMs: appConfig.deadlines.deletionPerPrefixMs,
          label: `cleanupOrgStorage:${prefix}`,
          operation: (key) => this.storage.deleteObject(key),
        });

        totalDeleted += result.completed.length;
        totalErrors += result.failed.length;

        if (result.abortedByDeadline > 0) {
          log.warn(
            { prefix, orgId, aborted: result.abortedByDeadline, deleted: result.completed.length },
            'Storage cleanup hit deadline, remaining objects deferred',
          );
        }

        if (keys.length > 0) {
          log.info(
            { prefix, attempted: keys.length, succeeded: result.completed.length, failed: result.failed.length, orgId },
            'Storage cleanup completed for prefix',
          );
        }
      } catch (err) {
        totalErrors++;
        log.error({ prefix, orgId, err }, 'Failed to list storage objects');
      }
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

  @OnWorkerEvent('failed')
  async onFailed(job: Job | undefined, error: Error) {
    if (!job) return;
    const maxAttempts = job.opts.attempts ?? 5;
    if (job.attemptsMade < maxAttempts) return;

    log.error(
      { error: error.message, attemptsMade: job.attemptsMade },
      'Deletion purge exhausted all retries — manual intervention required',
    );

    const failedEntityIds = this.parseFailedEntityIds(error.message);
    if (failedEntityIds.length === 0) return;

    const db = getDb();
    const pendingRequests = await db
      .select({ id: deletionRequests.id, entityId: deletionRequests.entityId, entityType: deletionRequests.entityType })
      .from(deletionRequests)
      .where(and(
        eq(deletionRequests.status, DELETION_REQUEST_STATUS.PENDING),
        inArray(deletionRequests.entityId, failedEntityIds),
      ))
      .limit(100);

    if (pendingRequests.length > 0) {
      await db.update(deletionRequests).set({
        status: DELETION_REQUEST_STATUS.FAILED,
      }).where(
        inArray(deletionRequests.id, pendingRequests.map(r => r.id)),
      );
    }

    for (const req of pendingRequests.filter(r => r.entityType === 'user')) {
      const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, req.entityId)).limit(1);
      if (user?.email) {
        await this.emailQueue.queueEmail({
          to: user.email,
          subject: 'Update on your account deletion request',
          templateId: 'system-alert',
          data: {
            title: 'Your deletion request needs more time',
            body: 'We encountered an issue processing your account deletion. Our team has been automatically notified and will resolve this shortly. Your data will be fully removed — no action is needed from you.',
            appUrl: appConfig.frontendUrl,
          },
          notificationId: null,
        }).catch(err => log.error({ err, userId: req.entityId }, 'Failed to send deletion delay email'));
      }
    }
  }

  private parseFailedEntityIds(errorMessage: string): string[] {
    const match = errorMessage.match(/\[([^\]]+)\]/);
    if (!match) return [];
    return match[1].split(',').map(s => s.trim().split(':')[1]).filter(Boolean);
  }
}
