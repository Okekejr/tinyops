import { Injectable, HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app-exception';
import { getDb, organizations, users, orgMembers, rules, executions, integrations, policies, deletionRequests } from '@tinyops/db';
import { eq, and, ne, sql, count } from 'drizzle-orm';
import type { PlanType } from '@tinyops/shared';
import { BillingService } from '../billing/billing.service';
import { EmailQueueService } from '../notifications/email-queue.service';
import { NotificationsService } from '../notifications/notifications.service';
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
    private readonly notificationsService: NotificationsService,
    private readonly auditWriter: AuditWriterService,
  ) {}
  async findById(id: string) {
    const db = getDb();
    const [org] = await db.select().from(organizations).where(eq(organizations.id, id)).limit(1);
    return org ?? null;
  }

  async findWithOwner(orgId: string): Promise<OrgWithOwner | null> {
    const db = getDb();
    const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org) return null;

    const [owner] = await db.select().from(users).where(eq(users.id, org.ownerId)).limit(1);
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
    const [ruleResult] = await db.select({ value: count() }).from(rules).where(eq(rules.orgId, orgId));
    const [execResult] = await db.select({ value: count() }).from(executions).where(eq(executions.orgId, orgId));
    const [intResult] = await db.select({ value: count() }).from(integrations).where(eq(integrations.orgId, orgId));
    const [memberResult] = await db.select({ value: count() }).from(orgMembers).where(eq(orgMembers.orgId, orgId));
    const [policyResult] = await db.select({ value: count() }).from(policies).where(eq(policies.orgId, orgId));
    return {
      ruleCount: ruleResult?.value ?? 0,
      executionCount: execResult?.value ?? 0,
      integrationCount: intResult?.value ?? 0,
      teamMemberCount: memberResult?.value ?? 0,
      policyCount: policyResult?.value ?? 0,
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

    try {
      await this.billingService.cancelSubscription(orgId);
    } catch (stripeError) {
      try {
        await db.transaction(async (tx) => {
          await tx.update(organizations).set({
            deletionStatus: 'active',
            deletionRequestedAt: null,
            deletionScheduledFor: null,
            deletionRequestedBy: null,
            deletionReason: null,
            deletionReasonDetail: null,
            updatedAt: new Date(),
          }).where(eq(organizations.id, orgId));

          await tx.delete(deletionRequests).where(and(
            eq(deletionRequests.entityId, orgId),
            eq(deletionRequests.entityType, 'organization'),
            eq(deletionRequests.status, 'pending'),
          ));
        });

        throw new AppException({
          code: 'SERVICE_UNAVAILABLE',
          message: "We couldn't cancel your subscription right now. Your organization has NOT been deleted. Please try again in a few minutes, or contact support if this continues.",
          status: HttpStatus.BAD_GATEWAY,
        });
      } catch (revertError) {
        if (revertError instanceof AppException) throw revertError;
        log.fatal({ orgId, userId, stripeError, revertError }, 'Double failure in org deletion: Stripe cancel failed AND DB revert failed');
        throw new AppException({
          code: 'INTERNAL_ERROR',
          message: "We couldn't complete this action. Our team has been automatically notified and will resolve this within 24 hours. No changes have been made to your subscription.",
          status: HttpStatus.INTERNAL_SERVER_ERROR,
        });
      }
    }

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
    const ownerName = owner?.name ?? owner?.email ?? 'The owner';
    const deletionDateStr = deletesAt.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

    this.notificationsService.notify({
      orgId,
      category: 'org_lifecycle',
      title: `"${org.name}" scheduled for deletion`,
      body: `${ownerName} scheduled "${org.name}" for deletion on ${deletionDateStr}.`,
      actionUrl: `${appConfig.frontendUrl}/settings?tab=danger`,
      resourceType: 'organization',
      resourceId: orgId,
      severity: 'danger',
      recipients: memberUsers.map((m) => ({ userId: m.userId, email: m.email, role: 'member' })),
      emailTemplateId: 'org-deletion-initiated',
      emailSubject: `"${org.name}" is scheduled for deletion`,
      emailData: {
        orgName: org.name,
        ownerName,
        ownerEmail: owner?.email ?? '',
        deletionDate: deletionDateStr,
        settingsUrl: `${appConfig.frontendUrl}/settings?tab=danger`,
      },
    }).catch((error) =>
      log.error({ error, orgId }, 'Failed to send deletion notification'),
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
      .select({ userId: orgMembers.userId, email: users.email })
      .from(orgMembers)
      .innerJoin(users, eq(users.id, orgMembers.userId))
      .where(eq(orgMembers.orgId, orgId));

    const [owner] = await db.select({ name: users.name }).from(users).where(eq(users.id, org.ownerId)).limit(1);

    this.notificationsService.notify({
      orgId,
      category: 'org_lifecycle',
      title: `"${org.name}" deletion cancelled`,
      body: `The scheduled deletion of "${org.name}" has been cancelled. No data was removed.`,
      actionUrl: `${appConfig.frontendUrl}/settings`,
      resourceType: 'organization',
      resourceId: orgId,
      severity: 'success',
      recipients: memberUsers.map((m) => ({ userId: m.userId, email: m.email, role: 'member' })),
      emailTemplateId: 'org-deletion-cancelled',
      emailSubject: `"${org.name}" deletion has been cancelled`,
      emailData: {
        orgName: org.name,
        ownerName: owner?.name ?? 'The owner',
        dashboardUrl: appConfig.frontendUrl,
      },
    }).catch((error) =>
      log.error({ error, orgId }, 'Failed to send deletion cancellation notification'),
    );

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
