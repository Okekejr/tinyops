import { Injectable, HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app-exception';
import { getDb, organizations, users, orgMembers, rules, executions, integrations, policies, deletionRequests } from '@tinyops/db';
import { eq, and, ne, sql, count } from 'drizzle-orm';
import type { PlanType } from '@tinyops/shared';
import { BillingService } from '../billing/billing.service';
import { EmailQueueService } from '../notifications/email-queue.service';
import { AuditWriterService } from '../../common/services/audit-writer.service';
import { appConfig } from '../../common/app-config';
import { logger } from '../../common/logger';

const log = logger.child({ service: 'OrganizationsService' });

export interface OrgStats {
  ruleCount: number;
  executionCount: number;
  integrationCount: number;
  teamMemberCount: number;
  policyCount: number;
}

export interface OrgDeletionStatus {
  isPendingDeletion: boolean;
  scheduledAt: string | null;
  deletesAt: string | null;
  initiatedBy: string | null;
}

export interface OrgWithOwner {
  id: string;
  name: string;
  slug: string;
  plan: PlanType;
  owner: { id: string; email: string; name: string | null };
}

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly billingService: BillingService,
    private readonly emailQueue: EmailQueueService,
    private readonly auditWriter: AuditWriterService,
  ) {}
  private static readonly ORG_SAFE_COLUMNS = {
    id: organizations.id,
    name: organizations.name,
    slug: organizations.slug,
    plan: organizations.plan,
    ownerId: organizations.ownerId,
    createdAt: organizations.createdAt,
    updatedAt: organizations.updatedAt,
    avatarUrl: organizations.avatarUrl,
    githubAvatarUrl: organizations.githubAvatarUrl,
    timezone: organizations.timezone,
    notificationPreferences: organizations.notificationPreferences,
    paymentStatus: organizations.paymentStatus,
    deletionStatus: organizations.deletionStatus,
    deletionScheduledFor: organizations.deletionScheduledFor,
  } as const;

  async findById(id: string) {
    const db = getDb();
    const [org] = await db.select(OrganizationsService.ORG_SAFE_COLUMNS).from(organizations).where(eq(organizations.id, id)).limit(1);
    return org ?? null;
  }

  async findByIdFull(id: string) {
    const db = getDb();
    const [org] = await db.select().from(organizations).where(eq(organizations.id, id)).limit(1);
    return org ?? null;
  }

  async findWithOwner(orgId: string): Promise<OrgWithOwner | null> {
    const db = getDb();
    const [org] = await db.select(OrganizationsService.ORG_SAFE_COLUMNS).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org) return null;

    const [owner] = await db.select({ id: users.id, email: users.email, name: users.name }).from(users).where(eq(users.id, org.ownerId)).limit(1);
    if (!owner) return null;

    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      plan: org.plan as PlanType,
      owner: { id: owner.id, email: owner.email, name: owner.name },
    };
  }

  async getMemberCount(orgId: string): Promise<number> {
    const db = getDb();
    const [result] = await db
      .select({ value: count() })
      .from(orgMembers)
      .where(eq(orgMembers.orgId, orgId));
    return result?.value ?? 0;
  }

  async updateOrg(orgId: string, data: { name?: string; slug?: string; timezone?: string }) {
    const db = getDb();

    if (data.slug) {
      const available = await this.isSlugAvailable(data.slug, orgId);
      if (!available) {
        throw new AppException({
          code: 'CONFLICT',
          message: 'This slug is already in use',
          status: HttpStatus.CONFLICT,
        });
      }
    }

    const setValues: Record<string, unknown> = { updatedAt: new Date() };
    if (data.name !== undefined) setValues.name = data.name;
    if (data.slug !== undefined) setValues.slug = data.slug;
    if (data.timezone !== undefined) setValues.timezone = data.timezone;

    try {
      const [updated] = await db
        .update(organizations)
        .set(setValues)
        .where(eq(organizations.id, orgId))
        .returning();

      return updated;
    } catch (err) {
      if (err instanceof Error && err.message.includes('organizations_slug_unique')) {
        throw new AppException({
          code: 'CONFLICT',
          message: 'This slug was just claimed by another organization',
          status: HttpStatus.CONFLICT,
        });
      }
      throw err;
    }
  }

  async isSlugAvailable(slug: string, excludeOrgId: string): Promise<boolean> {
    const db = getDb();
    const [existing] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(organizations)
      .where(and(eq(organizations.slug, slug), ne(organizations.id, excludeOrgId)));
    return (existing?.count ?? 0) === 0;
  }

  async updateAvatarUrl(orgId: string, avatarUrl: string | null) {
    const db = getDb();
    await db
      .update(organizations)
      .set({ avatarUrl, updatedAt: new Date() })
      .where(eq(organizations.id, orgId));
  }

  async updateNotificationPreferences(orgId: string, prefs: Record<string, unknown>) {
    const db = getDb();
    await db
      .update(organizations)
      .set({ notificationPreferences: prefs, updatedAt: new Date() })
      .where(eq(organizations.id, orgId));
  }

  async getOrgStats(orgId: string): Promise<OrgStats> {
    const db = getDb();
    const results = await Promise.allSettled([
      db.select({ value: count() }).from(rules).where(eq(rules.orgId, orgId)),
      db.select({ value: count() }).from(executions).where(eq(executions.orgId, orgId)),
      db.select({ value: count() }).from(integrations).where(eq(integrations.orgId, orgId)),
      db.select({ value: count() }).from(orgMembers).where(eq(orgMembers.orgId, orgId)),
      db.select({ value: count() }).from(policies).where(eq(policies.orgId, orgId)),
    ]);

    const getValue = (r: PromiseSettledResult<{ value: number }[]>) =>
      r.status === 'fulfilled' ? (r.value[0]?.value ?? 0) : 0;

    return {
      ruleCount: getValue(results[0]),
      executionCount: getValue(results[1]),
      integrationCount: getValue(results[2]),
      teamMemberCount: getValue(results[3]),
      policyCount: getValue(results[4]),
    };
  }

  async getDeletionStatus(orgId: string): Promise<OrgDeletionStatus> {
    const db = getDb();
    const [org] = await db
      .select({
        deletionStatus: organizations.deletionStatus,
        deletionRequestedAt: organizations.deletionRequestedAt,
        deletionScheduledFor: organizations.deletionScheduledFor,
        deletionRequestedBy: organizations.deletionRequestedBy,
      })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (!org) return { isPendingDeletion: false, scheduledAt: null, deletesAt: null, initiatedBy: null };
    return {
      isPendingDeletion: org.deletionStatus === 'pending_deletion',
      scheduledAt: org.deletionRequestedAt?.toISOString() ?? null,
      deletesAt: org.deletionScheduledFor?.toISOString() ?? null,
      initiatedBy: org.deletionRequestedBy ?? null,
    };
  }

  async initiateOrgDeletion(
    orgId: string,
    userId: string,
    reasons?: { slug: string; detail?: string },
  ): Promise<{ deletesAt: string }> {
    const db = getDb();
    const org = await this.findById(orgId);
    if (!org) {
      throw new AppException({ code: 'NOT_FOUND', message: 'Organization not found', status: HttpStatus.NOT_FOUND });
    }
    if (org.deletionStatus === 'pending_deletion') {
      throw new AppException({ code: 'CONFLICT', message: 'Organization is already pending deletion', status: HttpStatus.CONFLICT });
    }

    const now = new Date();
    const deletesAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    // Step 1: DB commit FIRST — mark as pending_deletion atomically
    await db.transaction(async (tx) => {
      await tx.update(organizations).set({
        deletionStatus: 'pending_deletion',
        deletionRequestedAt: now,
        deletionScheduledFor: deletesAt,
        deletionRequestedBy: userId,
        deletionReason: reasons?.slug ?? null,
        deletionReasonDetail: reasons?.detail ?? null,
        updatedAt: now,
      }).where(eq(organizations.id, orgId));

      await tx.insert(deletionRequests).values({
        entityType: 'organization',
        entityId: orgId,
        entityName: org.name,
        reason: reasons?.slug ?? null,
        reasonDetail: reasons?.detail ?? null,
        requestedBy: userId,
        requestedAt: now,
        scheduledFor: deletesAt,
        status: 'pending',
      });
    });

    // Step 2: Cancel Stripe subscription (idempotent) — revert DB on failure
    try {
      await this.billingService.cancelSubscriptionIdempotent(orgId);
    } catch (error) {
      log.error({ orgId, error }, 'Stripe cancellation failed during org deletion — reverting');
      try {
        await db.update(organizations).set({
          deletionStatus: 'active',
          deletionRequestedAt: null,
          deletionScheduledFor: null,
          deletionRequestedBy: null,
          deletionReason: null,
          deletionReasonDetail: null,
          updatedAt: new Date(),
        }).where(eq(organizations.id, orgId));

        await db.update(deletionRequests).set({
          status: 'failed',
          cancelledAt: new Date(),
        }).where(
          and(
            eq(deletionRequests.entityType, 'organization'),
            eq(deletionRequests.entityId, orgId),
            eq(deletionRequests.status, 'pending'),
          ),
        );
      } catch (revertError) {
        log.fatal(
          { orgId, stripeError: error, revertError },
          'CRITICAL: Stripe cancellation AND DB revert both failed — org in inconsistent state',
        );
      }

      throw new AppException({
        code: 'SERVICE_UNAVAILABLE',
        message: 'Unable to cancel subscription. Please try again.',
        status: HttpStatus.SERVICE_UNAVAILABLE,
        recoverable: true,
        recoveryHint: 'Try again in a few moments. If the problem persists, contact support.',
      });
    }

    // Step 3: Notifications (non-critical)
    const memberUsers = await db
      .select({
        userId: orgMembers.userId,
        email: users.email,
        name: users.name,
      })
      .from(orgMembers)
      .innerJoin(users, eq(users.id, orgMembers.userId))
      .where(eq(orgMembers.orgId, orgId));

    const [owner] = await db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, org.ownerId)).limit(1);
    const appUrl = appConfig.frontendUrl;
    const deletionDateStr = deletesAt.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

    const emailJobs = memberUsers.map((member) => ({
      to: member.email,
      subject: `"${org.name}" is scheduled for deletion`,
      templateId: 'org-deletion-initiated' as const,
      data: {
        orgName: org.name,
        ownerName: owner?.name ?? owner?.email ?? 'The owner',
        ownerEmail: owner?.email ?? '',
        deletionDate: deletionDateStr,
        settingsUrl: `${appUrl}/settings?tab=danger`,
        isOwner: member.userId === org.ownerId,
        recipientName: member.name ?? member.email.split('@')[0],
      },
      notificationId: null,
    }));

    await this.emailQueue.queueEmailBulk(emailJobs).catch((err) =>
      log.error({ err }, 'Failed to queue deletion notification emails'),
    );

    await this.auditWriter.write({
      orgId,
      actorId: userId,
      action: 'org.deletion_initiated',
      resourceType: 'organization',
      resourceId: orgId,
      resourceName: org.name,
      metadata: { reason: reasons?.slug ?? null, scheduledFor: deletesAt.toISOString() },
    });

    return { deletesAt: deletesAt.toISOString() };
  }

  async cancelOrgDeletion(orgId: string, userId: string): Promise<void> {
    const db = getDb();
    const org = await this.findById(orgId);
    if (!org) {
      throw new AppException({ code: 'NOT_FOUND', message: 'Organization not found', status: HttpStatus.NOT_FOUND });
    }
    if (org.deletionStatus !== 'pending_deletion') {
      throw new AppException({ code: 'CONFLICT', message: 'Organization is not pending deletion', status: HttpStatus.CONFLICT });
    }

    await db.update(organizations).set({
      deletionStatus: 'active',
      deletionRequestedAt: null,
      deletionScheduledFor: null,
      deletionRequestedBy: null,
      deletionReason: null,
      deletionReasonDetail: null,
      updatedAt: new Date(),
    }).where(eq(organizations.id, orgId));

    await db.update(deletionRequests).set({
      status: 'cancelled',
      cancelledAt: new Date(),
    }).where(and(
      eq(deletionRequests.entityId, orgId),
      eq(deletionRequests.entityType, 'organization'),
      eq(deletionRequests.status, 'pending'),
    ));

    const memberUsers = await db
      .select({ email: users.email })
      .from(orgMembers)
      .innerJoin(users, eq(users.id, orgMembers.userId))
      .where(eq(orgMembers.orgId, orgId));

    const [owner] = await db.select({ name: users.name }).from(users).where(eq(users.id, org.ownerId)).limit(1);
    const appUrl = appConfig.frontendUrl;

    const emailJobs = memberUsers.map((member) => ({
      to: member.email,
      subject: `"${org.name}" deletion has been cancelled`,
      templateId: 'org-deletion-cancelled' as const,
      data: {
        orgName: org.name,
        ownerName: owner?.name ?? 'The owner',
        dashboardUrl: appUrl,
      },
      notificationId: null,
    }));

    await this.emailQueue.queueEmailBulk(emailJobs);

    await this.auditWriter.write({
      orgId,
      actorId: userId,
      action: 'org.deletion_cancelled',
      resourceType: 'organization',
      resourceId: orgId,
      resourceName: org.name,
      metadata: null,
    });
  }
}
