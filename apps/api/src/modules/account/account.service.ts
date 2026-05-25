import { Injectable, HttpStatus } from '@nestjs/common';
import { randomBytes, createHash } from 'crypto';
import { getDb, users, organizations, orgMembers, deletionRequests, auditEvents } from '@tinyops/db';
import { eq, and, count, desc, inArray, sql, lt, gte, or } from 'drizzle-orm';
import { AppException } from '../../common/app-exception';
import { EmailQueueService } from '../notifications/email-queue.service';
import { AuditWriterService } from '../../common/services/audit-writer.service';
import { appConfig } from '../../common/app-config';
import { logger } from '../../common/logger';

export interface AccountDeletionStatus {
  isPendingDeletion: boolean;
  scheduledAt: string | null;
  deletesAt: string | null;
  canDelete: boolean;
  blockingOrgs: Array<{
    id: string;
    name: string;
    memberCount: number;
    ownerSince: string;
    hasAdmins: boolean;
  }>;
  hasActiveToken: boolean;
  tokenExpiresAt: string | null;
}

@Injectable()
export class AccountService {
  constructor(
    private readonly emailQueue: EmailQueueService,
    private readonly auditWriter: AuditWriterService,
  ) {}

  async markOnboardingComplete(userId: string): Promise<void> {
    const db = getDb();
    await db
      .update(users)
      .set({ onboardedAt: new Date() })
      .where(eq(users.id, userId));
  }

  private async getUserPrimaryOrgId(userId: string): Promise<string | null> {
    const db = getDb();
    const [membership] = await db
      .select({ orgId: orgMembers.orgId })
      .from(orgMembers)
      .where(eq(orgMembers.userId, userId))
      .orderBy(desc(orgMembers.createdAt))
      .limit(1);
    return membership?.orgId ?? null;
  }

  async canDeleteAccount(userId: string): Promise<{
    canDelete: boolean;
    blockingOrgs: AccountDeletionStatus['blockingOrgs'];
  }> {
    const db = getDb();
    const ownedOrgs = await db
      .select({
        id: organizations.id,
        name: organizations.name,
        createdAt: organizations.createdAt,
      })
      .from(organizations)
      .where(eq(organizations.ownerId, userId))
      .limit(100);

    if (ownedOrgs.length === 0) {
      return { canDelete: true, blockingOrgs: [] };
    }

    const orgIds = ownedOrgs.map((o) => o.id);
    const memberStats = await db
      .select({
        orgId: orgMembers.orgId,
        totalCount: sql<number>`count(*)::int`,
        adminCount: sql<number>`count(*) filter (where ${orgMembers.role} = 'admin')::int`,
      })
      .from(orgMembers)
      .where(inArray(orgMembers.orgId, orgIds))
      .groupBy(orgMembers.orgId);

    const statsMap = new Map(memberStats.map((s) => [s.orgId, s]));

    const blockingOrgs: AccountDeletionStatus['blockingOrgs'] = ownedOrgs.map((org) => {
      const stats = statsMap.get(org.id);
      return {
        id: org.id,
        name: org.name,
        memberCount: stats?.totalCount ?? 0,
        ownerSince: org.createdAt?.toISOString() ?? '',
        hasAdmins: (stats?.adminCount ?? 0) > 0,
      };
    });

    return { canDelete: blockingOrgs.length === 0, blockingOrgs };
  }

  async getAccountDeletionStatus(userId: string): Promise<AccountDeletionStatus> {
    const db = getDb();
    const [user] = await db
      .select({
        deletionStatus: users.deletionStatus,
        deletionRequestedAt: users.deletionRequestedAt,
        deletionScheduledFor: users.deletionScheduledFor,
        deletionConfirmToken: users.deletionConfirmToken,
        deletionConfirmTokenExpiresAt: users.deletionConfirmTokenExpiresAt,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const { canDelete, blockingOrgs } = await this.canDeleteAccount(userId);

    const hasActiveToken = !!user?.deletionConfirmToken && (
      !user.deletionConfirmTokenExpiresAt || user.deletionConfirmTokenExpiresAt > new Date()
    );

    return {
      isPendingDeletion: user?.deletionStatus === 'pending_deletion',
      scheduledAt: user?.deletionRequestedAt?.toISOString() ?? null,
      deletesAt: user?.deletionScheduledFor?.toISOString() ?? null,
      canDelete,
      blockingOrgs,
      hasActiveToken,
      tokenExpiresAt: user?.deletionConfirmTokenExpiresAt?.toISOString() ?? null,
    };
  }

  async requestAccountDeletion(
    userId: string,
    reasons?: { slug: string; detail?: string },
  ): Promise<{ email: string }> {
    const db = getDb();
    const { canDelete, blockingOrgs } = await this.canDeleteAccount(userId);
    if (!canDelete) {
      throw new AppException({
        code: 'CONFLICT',
        message: `Cannot delete account: you are the sole owner of ${blockingOrgs.length} organization(s). Transfer ownership first.`,
        status: HttpStatus.CONFLICT,
        details: { blockingOrgs },
      });
    }

    const [user] = await db
      .select({ email: users.email, deletionStatus: users.deletionStatus })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!user) {
      throw new AppException({ code: 'NOT_FOUND', message: 'User not found', status: HttpStatus.NOT_FOUND });
    }
    if (user.deletionStatus === 'pending_deletion') {
      throw new AppException({ code: 'CONFLICT', message: 'Account is already pending deletion', status: HttpStatus.CONFLICT });
    }

    const rawToken = randomBytes(32).toString('hex');
    const hashedToken = createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    await db.update(users).set({
      deletionConfirmToken: hashedToken,
      deletionConfirmTokenExpiresAt: expiresAt,
      updatedAt: new Date(),
    }).where(eq(users.id, userId));

    const confirmUrl = `${appConfig.frontendUrl}/account/confirm-deletion?token=${rawToken}`;

    await this.emailQueue.queueEmail({
      to: user.email,
      subject: 'Confirm your account deletion',
      templateId: 'account-deletion-confirm',
      data: { confirmUrl, expiresIn: '24 hours' },
      notificationId: null,
    });

    const auditOrgId = await this.getUserPrimaryOrgId(userId);
    if (auditOrgId) {
      await this.auditWriter.write({
        orgId: auditOrgId,
        actorId: userId,
        action: 'account.deletion_requested',
        resourceType: 'user',
        resourceId: userId,
        resourceName: user.email,
        metadata: { reason: reasons?.slug ?? null },
      });
    }

    return { email: user.email };
  }

  async confirmAccountDeletion(token: string): Promise<{ deletesAt: string }> {
    const db = getDb();
    const hashedToken = createHash('sha256').update(token).digest('hex');

    const [user] = await db
      .select({
        id: users.id,
        email: users.email,
        deletionConfirmToken: users.deletionConfirmToken,
        deletionConfirmTokenExpiresAt: users.deletionConfirmTokenExpiresAt,
        deletionStatus: users.deletionStatus,
      })
      .from(users)
      .where(eq(users.deletionConfirmToken, hashedToken))
      .limit(1);

    if (!user) {
      logger.warn(
        { tokenPrefix: token.slice(0, 8), reason: 'not_found_or_expired' },
        'Account deletion token validation failed',
      );
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'This link is not valid. It may have been used already, copied incorrectly, or belongs to a different account.',
        status: HttpStatus.BAD_REQUEST,
      });
    }

    if (user.deletionConfirmTokenExpiresAt && user.deletionConfirmTokenExpiresAt < new Date()) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'This link has expired. Please initiate account deletion again from Settings.',
        status: HttpStatus.BAD_REQUEST,
      });
    }

    if (user.deletionStatus === 'pending_deletion') {
      throw new AppException({
        code: 'CONFLICT',
        message: 'Account is already pending deletion',
        status: HttpStatus.CONFLICT,
      });
    }

    const now = new Date();
    const deletesAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    await db.update(users).set({
      deletionStatus: 'pending_deletion',
      deletionRequestedAt: now,
      deletionScheduledFor: deletesAt,
      deletionConfirmToken: null,
      deletionConfirmTokenExpiresAt: null,
      updatedAt: now,
    }).where(eq(users.id, user.id));

    await db.insert(deletionRequests).values({
      entityType: 'user',
      entityId: user.id,
      entityName: user.email,
      requestedBy: user.id,
      requestedAt: now,
      scheduledFor: deletesAt,
      status: 'pending',
    });

    const confirmAuditOrgId = await this.getUserPrimaryOrgId(user.id);
    if (confirmAuditOrgId) {
      await this.auditWriter.write({
        orgId: confirmAuditOrgId,
        actorId: user.id,
        action: 'account.deletion_confirmed',
        resourceType: 'user',
        resourceId: user.id,
        resourceName: user.email,
        metadata: { deletesAt: deletesAt.toISOString() },
      });
    }

    return { deletesAt: deletesAt.toISOString() };
  }

  async cancelAccountDeletion(userId: string): Promise<void> {
    const db = getDb();
    const [user] = await db
      .select({ deletionStatus: users.deletionStatus, email: users.email, deletionConfirmToken: users.deletionConfirmToken })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user) {
      throw new AppException({ code: 'NOT_FOUND', message: 'User not found', status: HttpStatus.NOT_FOUND });
    }
    if (user.deletionStatus !== 'pending_deletion' && !user.deletionConfirmToken) {
      throw new AppException({ code: 'CONFLICT', message: 'Account is not pending deletion', status: HttpStatus.CONFLICT });
    }

    await db.update(users).set({
      deletionStatus: 'active',
      deletionRequestedAt: null,
      deletionScheduledFor: null,
      deletionConfirmToken: null,
      deletionConfirmTokenExpiresAt: null,
      updatedAt: new Date(),
    }).where(eq(users.id, userId));

    await db.update(deletionRequests).set({
      status: 'cancelled',
      cancelledAt: new Date(),
    }).where(and(
      eq(deletionRequests.entityId, userId),
      eq(deletionRequests.entityType, 'user'),
      eq(deletionRequests.status, 'pending'),
    ));

    const cancelAuditOrgId = await this.getUserPrimaryOrgId(userId);
    if (cancelAuditOrgId) {
      await this.auditWriter.write({
        orgId: cancelAuditOrgId,
        actorId: userId,
        action: 'account.deletion_cancelled',
        resourceType: 'user',
        resourceId: userId,
        resourceName: user.email,
        metadata: null,
      });
    }
  }

  async resendDeletionEmail(userId: string): Promise<{ sentAt: string; expiresAt: string }> {
    const db = getDb();
    const [user] = await db
      .select({
        email: users.email,
        name: users.name,
        deletionStatus: users.deletionStatus,
        deletionConfirmToken: users.deletionConfirmToken,
        deletionConfirmTokenExpiresAt: users.deletionConfirmTokenExpiresAt,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'User not found.',
        status: HttpStatus.BAD_REQUEST,
      });
    }

    if (!user.deletionConfirmToken) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'No active deletion request. Please start a new deletion request from Settings.',
        status: HttpStatus.BAD_REQUEST,
      });
    }

    const rawToken = randomBytes(32).toString('hex');
    const hashedToken = createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    await db.update(users).set({
      deletionConfirmToken: hashedToken,
      deletionConfirmTokenExpiresAt: expiresAt,
    }).where(eq(users.id, userId));

    const confirmUrl = `${appConfig.frontendUrl}/account/confirm-deletion?token=${rawToken}`;
    await this.emailQueue.queueEmail({
      to: user.email,
      subject: 'Confirm your account deletion',
      templateId: 'account-deletion-confirm',
      data: { confirmUrl, expiresIn: '24 hours' },
      notificationId: null,
    });

    return {
      sentAt: new Date().toISOString(),
      expiresAt: expiresAt.toISOString(),
    };
  }

  private static readonly SECURITY_ACTIONS = [
    'account.deletion_requested',
    'account.deletion_confirmed',
    'account.deletion_cancelled',
    'notification.preference_changed',
    'notification.bulk_preferences_changed',
    'notification.unsubscribe_token_revoked',
    'auth.login',
    'auth.password_changed',
    'auth.session_revoked',
  ] as const;

  async getSecurityEvents(
    userId: string,
    orgId: string,
    options: { limit: number; before?: Date; period?: string },
  ): Promise<{ events: any[]; hasMore: boolean }> {
    const db = getDb();
    const { limit, before, period } = options;

    let periodStart: Date | undefined;
    if (period === '7d') periodStart = new Date(Date.now() - 7 * 86_400_000);
    else if (period === '30d') periodStart = new Date(Date.now() - 30 * 86_400_000);
    else if (period === '90d') periodStart = new Date(Date.now() - 90 * 86_400_000);

    const conditions = [
      eq(auditEvents.orgId, orgId),
      inArray(auditEvents.action, [...AccountService.SECURITY_ACTIONS]),
      or(
        eq(auditEvents.actorId, userId),
        and(
          eq(auditEvents.resourceType, 'account'),
          eq(auditEvents.resourceId, userId),
        ),
      ),
    ];

    if (before) conditions.push(lt(auditEvents.createdAt, before));
    if (periodStart) conditions.push(gte(auditEvents.createdAt, periodStart));

    const events = await db
      .select()
      .from(auditEvents)
      .where(and(...conditions))
      .orderBy(desc(auditEvents.createdAt))
      .limit(limit + 1);

    const hasMore = events.length > limit;
    if (hasMore) events.pop();

    return {
      events: events.map((event) => ({
        id: event.id,
        action: event.action,
        resourceType: event.resourceType,
        resourceId: event.resourceId,
        metadata: event.metadata,
        createdAt: event.createdAt?.toISOString() ?? null,
      })),
      hasMore,
    };
  }
}
