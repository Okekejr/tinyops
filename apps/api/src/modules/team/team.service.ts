import {
  Injectable,
  Inject,
  HttpStatus,
} from '@nestjs/common';
import type IORedis from 'ioredis';
import { AppException } from '../../common/app-exception';
import { escapeIlike } from '../../common/utils/escape-ilike';
import { logger } from '../../common/logger';

const log = logger.child({ service: 'TeamService' });
import {
  getDb,
  orgMembers,
  users,
  organizations,
  teamInvitations,
  auditEvents,
  failedAuditEvents,
  ownershipTransfers,
} from '@tinyops/db';
import { eq, and, desc, asc, sql, gt, count } from 'drizzle-orm';
import { randomBytes, createHash } from 'crypto';
import { PLAN_LIMITS, TIME_MS, type PlanType } from '@tinyops/shared';
import { AuditWriterService } from '../../common/services/audit-writer.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RecipientResolver } from '../notifications/recipient-resolver';
import { BillingService } from '../billing/billing.service';
import { clearMembershipCache } from '../auth/guards/role-freshness.guard';
import { appConfig } from '../../common/app-config';

const INVITATION_EXPIRY_DAYS = 7;
const ALLOWED_INVITE_ROLES = ['member', 'admin'] as const;
const MAX_GRACE_MS = 2 * 60 * 60 * 1000;

@Injectable()
export class TeamService {
  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly auditWriter: AuditWriterService,
    private readonly notificationsService: NotificationsService,
    private readonly recipientResolver: RecipientResolver,
    private readonly billingService: BillingService,
  ) {}

  async listMembers(orgId: string, options?: { page?: number; pageSize?: number; search?: string; role?: string }) {
    const db = getDb();
    const page = options?.page ?? 1;
    const pageSize = Math.min(options?.pageSize ?? 50, 200);
    const offset = (page - 1) * pageSize;

    const conditions: any[] = [eq(orgMembers.orgId, orgId)];
    if (options?.role) conditions.push(eq(orgMembers.role, options.role));
    if (options?.search) {
      const escaped = escapeIlike(options.search);
      conditions.push(
        sql`(${users.name} ILIKE ${'%' + escaped + '%'} OR ${users.email} ILIKE ${'%' + escaped + '%'})`,
      );
    }

    const [rows, [{ total }]] = await Promise.all([
      db
        .select({
          id: orgMembers.id,
          userId: orgMembers.userId,
          orgId: orgMembers.orgId,
          role: orgMembers.role,
          createdAt: orgMembers.createdAt,
          name: users.name,
          email: users.email,
          avatarUrl: users.avatarUrl,
        })
        .from(orgMembers)
        .innerJoin(users, eq(orgMembers.userId, users.id))
        .where(and(...conditions))
        .orderBy(
          sql`CASE ${orgMembers.role} WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END`,
          orgMembers.createdAt,
        )
        .limit(pageSize)
        .offset(offset),
      db
        .select({ total: count() })
        .from(orgMembers)
        .innerJoin(users, eq(orgMembers.userId, users.id))
        .where(and(...conditions)),
    ]);

    return { data: rows, total: total ?? 0, page, pageSize };
  }

  async getMemberStats(orgId: string) {
    const db = getDb();
    const rows = await db
      .select({ role: orgMembers.role, count: count() })
      .from(orgMembers)
      .where(eq(orgMembers.orgId, orgId))
      .groupBy(orgMembers.role);
    return rows;
  }

  async sendInvitation(
    orgId: string,
    email: string,
    role: string,
    invitedBy: string,
    orgPlan: PlanType,
  ) {
    if (!ALLOWED_INVITE_ROLES.includes(role as typeof ALLOWED_INVITE_ROLES[number])) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: `Invalid role: ${role}. Must be one of: ${ALLOWED_INVITE_ROLES.join(', ')}`, status: HttpStatus.BAD_REQUEST });
    }

    const db = getDb();

    const memberCount = await this.getMemberAndInviteCount(orgId);
    const limit = PLAN_LIMITS[orgPlan].maxTeamMembers;
    if (limit !== -1 && memberCount >= limit) {
      throw new AppException({ code: 'PLAN_LIMIT_EXCEEDED', message: `Your ${orgPlan} plan allows ${limit} team member${limit === 1 ? '' : 's'}. Upgrade to invite more.`, status: HttpStatus.FORBIDDEN, details: { resource: 'team_members' } });
    }

    const [existingUser] = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existingUser) {
      const [existingMember] = await db
        .select()
        .from(orgMembers)
        .where(
          and(
            eq(orgMembers.orgId, orgId),
            eq(orgMembers.userId, existingUser.id),
          ),
        )
        .limit(1);

      if (existingMember) {
        throw new AppException({ code: 'CONFLICT', message: 'This person is already a member', status: HttpStatus.CONFLICT });
      }

      await db.insert(orgMembers).values({
        orgId,
        userId: existingUser.id,
        role,
      });

      await this.auditWriter.write({
        orgId, actorId: invitedBy, action: 'team.member_invited', resourceType: 'team',
        resourceId: null, resourceName: existingUser.name ?? email,
        metadata: { email, role, autoJoined: true },
      });

      return { status: 'joined', email, role };
    }

    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(
      Date.now() + INVITATION_EXPIRY_DAYS * 24 * 60 * 60 * 1000,
    );

    const [existingInvite] = await db
      .select({ id: teamInvitations.id, status: teamInvitations.status, expiresAt: teamInvitations.expiresAt })
      .from(teamInvitations)
      .where(
        and(
          eq(teamInvitations.orgId, orgId),
          eq(teamInvitations.email, email),
        ),
      )
      .limit(1);

    if (existingInvite) {
      if (existingInvite.status === 'pending' && existingInvite.expiresAt > new Date()) {
        throw new AppException({ code: 'CONFLICT', message: 'An invitation has already been sent to this email', status: HttpStatus.CONFLICT });
      }
      await db
        .update(teamInvitations)
        .set({ role, invitedBy, token, status: 'pending', expiresAt, acceptedAt: null })
        .where(eq(teamInvitations.id, existingInvite.id));

      return { status: 'invited', id: existingInvite.id, email, role, expiresAt };
    }

    const [invitation] = await db
      .insert(teamInvitations)
      .values({ orgId, email, role, invitedBy, token, expiresAt })
      .returning();

    const [org] = await db
      .select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const [inviter] = await db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, invitedBy))
      .limit(1);

    const inviterName = inviter?.name ?? 'A team member';
    const orgName = org?.name ?? 'a team';
    await this.notificationsService.notify({
      orgId,
      category: 'team_updates',
      title: `${inviterName} invited you to ${orgName}`,
      body: `You've been invited as ${role}`,
      actionUrl: `${appConfig.frontendUrl}/invite/${token}`,
      resourceType: 'team',
      resourceId: invitation.id,
      severity: 'info',
      recipients: [{ userId: null, email, role: 'invitee' }],
      emailTemplateId: 'team-invitation',
      emailSubject: `${inviterName} invited you to ${orgName} on TinyOps`,
      emailData: {
        inviterName,
        orgName,
        role,
        token,
        expiresAt: expiresAt.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
        appUrl: appConfig.frontendUrl,
      },
    });

    return { status: 'invited', id: invitation.id, email, role, expiresAt };
  }

  async listInvitations(orgId: string, status = 'pending') {
    const db = getDb();
    return db
      .select({
        id: teamInvitations.id,
        orgId: teamInvitations.orgId,
        email: teamInvitations.email,
        role: teamInvitations.role,
        status: teamInvitations.status,
        invitedBy: teamInvitations.invitedBy,
        expiresAt: teamInvitations.expiresAt,
        createdAt: teamInvitations.createdAt,
      })
      .from(teamInvitations)
      .where(
        and(
          eq(teamInvitations.orgId, orgId),
          eq(teamInvitations.status, status),
        ),
      )
      .orderBy(desc(teamInvitations.createdAt))
      .limit(50);
  }

  async resendInvitation(orgId: string, invitationId: string) {
    const db = getDb();
    const [invitation] = await db
      .select({
        id: teamInvitations.id,
        email: teamInvitations.email,
        role: teamInvitations.role,
        token: teamInvitations.token,
        status: teamInvitations.status,
        expiresAt: teamInvitations.expiresAt,
      })
      .from(teamInvitations)
      .where(
        and(
          eq(teamInvitations.id, invitationId),
          eq(teamInvitations.orgId, orgId),
        ),
      )
      .limit(1);

    if (!invitation) throw new AppException({ code: 'NOT_FOUND', message: 'Invitation not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    if (invitation.status !== 'pending')
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Invitation is not pending', status: HttpStatus.BAD_REQUEST });

    const [org] = await db
      .select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    const orgName = org?.name ?? 'a team';
    await this.notificationsService.notify({
      orgId,
      category: 'team_updates',
      title: `Reminder: You've been invited to ${orgName}`,
      body: 'You have a pending invitation',
      actionUrl: `${appConfig.frontendUrl}/invite/${invitation.token}`,
      resourceType: 'team',
      resourceId: invitationId,
      severity: 'info',
      recipients: [{ userId: null, email: invitation.email, role: 'invitee' }],
      emailTemplateId: 'team-invitation',
      emailSubject: `Reminder: You've been invited to ${orgName} on TinyOps`,
      emailData: {
        inviterName: 'Your team',
        orgName,
        role: invitation.role,
        token: invitation.token,
        expiresAt: invitation.expiresAt.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
        appUrl: appConfig.frontendUrl,
      },
    });

    return { success: true };
  }

  async revokeInvitation(orgId: string, invitationId: string) {
    const db = getDb();
    const [invitation] = await db
      .select({ id: teamInvitations.id, status: teamInvitations.status })
      .from(teamInvitations)
      .where(
        and(
          eq(teamInvitations.id, invitationId),
          eq(teamInvitations.orgId, orgId),
        ),
      )
      .limit(1);

    if (!invitation) throw new AppException({ code: 'NOT_FOUND', message: 'Invitation not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    if (invitation.status !== 'pending')
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Invitation is not pending', status: HttpStatus.BAD_REQUEST });

    await db
      .update(teamInvitations)
      .set({ status: 'revoked' })
      .where(eq(teamInvitations.id, invitationId));

    return { success: true };
  }

  async getInvitationPreview(token: string, userId: string) {
    const db = getDb();
    const [invitation] = await db
      .select({
        id: teamInvitations.id,
        orgId: teamInvitations.orgId,
        email: teamInvitations.email,
        role: teamInvitations.role,
        status: teamInvitations.status,
        expiresAt: teamInvitations.expiresAt,
        invitedBy: teamInvitations.invitedBy,
      })
      .from(teamInvitations)
      .where(eq(teamInvitations.token, token))
      .limit(1);

    if (!invitation) {
      throw new AppException({
        code: 'NOT_FOUND',
        message: 'Invitation not found',
        status: HttpStatus.NOT_FOUND,
        recoverable: false,
      });
    }

    const [org] = await db
      .select({ name: organizations.name, plan: organizations.plan })
      .from(organizations)
      .where(eq(organizations.id, invitation.orgId))
      .limit(1);

    let inviterEmail: string | null = null;
    if (invitation.invitedBy) {
      const [inviter] = await db
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, invitation.invitedBy))
        .limit(1);
      inviterEmail = inviter?.email ?? null;
    }

    const [memberCountResult] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(orgMembers)
      .where(eq(orgMembers.orgId, invitation.orgId))
      .limit(1);

    const [existingMember] = await db
      .select({ id: orgMembers.id })
      .from(orgMembers)
      .where(and(eq(orgMembers.orgId, invitation.orgId), eq(orgMembers.userId, userId)))
      .limit(1);

    return {
      orgName: org?.name ?? 'Unknown team',
      plan: org?.plan ?? 'free',
      role: invitation.role,
      inviterEmail: inviterEmail ?? 'A team member',
      memberCount: memberCountResult?.count ?? 0,
      status: invitation.status,
      expired: invitation.expiresAt < new Date(),
      alreadyMember: !!existingMember,
    };
  }

  async acceptInvitation(token: string, userId: string, userEmail: string) {
    const db = getDb();
    const [invitation] = await db
      .select({
        id: teamInvitations.id,
        orgId: teamInvitations.orgId,
        email: teamInvitations.email,
        role: teamInvitations.role,
        status: teamInvitations.status,
        expiresAt: teamInvitations.expiresAt,
      })
      .from(teamInvitations)
      .where(eq(teamInvitations.token, token))
      .limit(1);

    if (!invitation) throw new AppException({ code: 'NOT_FOUND', message: 'Invitation not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    if (invitation.status !== 'pending')
      throw new AppException({ code: 'CONFLICT', message: 'This invitation has already been used', status: HttpStatus.CONFLICT });
    if (invitation.expiresAt < new Date())
      throw new AppException({ code: 'GONE', message: 'This invitation has expired', status: HttpStatus.GONE, recoverable: false });
    if (invitation.email.toLowerCase() !== userEmail.toLowerCase())
      throw new AppException({ code: 'FORBIDDEN', message: `This invitation was sent to ${invitation.email}. Please sign in with that email to accept.`, status: HttpStatus.FORBIDDEN, recoverable: false });

    await db.transaction(async (tx) => {
      await tx
        .update(teamInvitations)
        .set({ status: 'accepted', acceptedAt: new Date() })
        .where(eq(teamInvitations.id, invitation.id));

      await tx.insert(orgMembers).values({
        orgId: invitation.orgId,
        userId,
        role: invitation.role,
      });
    });

    await this.auditWriter.write({
      orgId: invitation.orgId, actorId: userId, action: 'team.member_invited', resourceType: 'team',
      resourceId: null, resourceName: userEmail,
      metadata: { email: userEmail, role: invitation.role },
    });

    const [org] = await db
      .select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, invitation.orgId))
      .limit(1);
    this.notificationsService.notify({
      orgId: invitation.orgId,
      category: 'team_updates',
      title: `${userEmail.split('@')[0]} joined ${org?.name ?? 'the team'}`,
      body: `Joined as ${invitation.role}`,
      actionUrl: '/settings?tab=team',
      resourceType: 'team',
      resourceId: userId,
      severity: 'info',
      recipients: [],
    }).catch((error) => log.warn({ error: String(error), orgId: invitation.orgId }, 'Failed to send team join notification'));

    return { success: true, orgId: invitation.orgId, role: invitation.role };
  }

  async changeRole(
    orgId: string,
    memberId: string,
    newRole: string,
    actorId: string,
    actorRole: string,
  ) {
    if (!ALLOWED_INVITE_ROLES.includes(newRole as typeof ALLOWED_INVITE_ROLES[number])) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: `Invalid role: ${newRole}. Must be one of: ${ALLOWED_INVITE_ROLES.join(', ')}`, status: HttpStatus.BAD_REQUEST });
    }

    const db = getDb();
    const [member] = await db
      .select()
      .from(orgMembers)
      .where(and(eq(orgMembers.id, memberId), eq(orgMembers.orgId, orgId)))
      .limit(1);

    if (!member) throw new AppException({ code: 'NOT_FOUND', message: 'Member not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    if (member.role === 'owner')
      throw new AppException({ code: 'FORBIDDEN', message: 'Cannot change the owner role directly. Use transfer ownership instead.', status: HttpStatus.FORBIDDEN, recoverable: false });
    if (newRole === 'admin' && actorRole !== 'owner')
      throw new AppException({ code: 'FORBIDDEN', message: 'Only the owner can assign admin role', status: HttpStatus.FORBIDDEN, recoverable: false });

    const oldRole = member.role;
    const [updated] = await db
      .update(orgMembers)
      .set({ role: newRole })
      .where(eq(orgMembers.id, memberId))
      .returning();

    clearMembershipCache(member.userId, orgId);

    await this.auditWriter.write({
      orgId, actorId, action: 'team.member_role_changed', resourceType: 'team',
      resourceId: member.userId, resourceName: null,
      metadata: { before: { role: oldRole }, after: { role: newRole } },
    });

    const isDemotion = this.isRoleDemotion(oldRole, newRole);
    if (isDemotion) {
      try {
        const [actor] = await db
          .select({ name: users.name, email: users.email })
          .from(users)
          .where(eq(users.id, actorId))
          .limit(1);

        const [recipient] = await db
          .select({ email: users.email })
          .from(users)
          .where(eq(users.id, member.userId))
          .limit(1);

        const actorLabel = actor?.name ?? actor?.email?.split('@')[0] ?? 'An admin';

        this.notificationsService.notify({
          orgId,
          category: 'team_updates',
          title: `Your role was changed to ${newRole}`,
          body: `${actorLabel} changed your role from ${oldRole} to ${newRole}. Some features are no longer accessible. Contact the org owner if you have questions.`,
          actionUrl: '/settings',
          resourceType: 'team',
          resourceId: member.userId,
          severity: 'warning',
          recipients: [{ userId: member.userId, email: recipient?.email ?? '', role: newRole, reason: 'target' }],
        }).catch(err => log.error({ err, userId: member.userId }, 'Failed to send role-change notification'));
      } catch (err) {
        log.error({ err, userId: member.userId, orgId }, 'Failed to prepare role-change notification');
      }
    }

    return updated;
  }

  async removeMember(orgId: string, memberId: string, actorId: string) {
    const db = getDb();
    const [member] = await db
      .select()
      .from(orgMembers)
      .where(and(eq(orgMembers.id, memberId), eq(orgMembers.orgId, orgId)))
      .limit(1);

    if (!member) throw new AppException({ code: 'NOT_FOUND', message: 'Member not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    if (member.userId === actorId)
      throw new AppException({ code: 'FORBIDDEN', message: 'Cannot remove yourself', status: HttpStatus.FORBIDDEN, recoverable: false });
    if (member.role === 'owner')
      throw new AppException({ code: 'FORBIDDEN', message: 'Cannot remove the owner', status: HttpStatus.FORBIDDEN, recoverable: false });

    if (member.role === 'admin') {
      const adminCount = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(orgMembers)
        .where(
          and(
            eq(orgMembers.orgId, orgId),
            sql`${orgMembers.role} IN ('admin', 'owner')`,
          ),
        );
      if (adminCount[0].count <= 1) {
        throw new AppException({ code: 'FORBIDDEN', message: 'Cannot remove the last admin. Promote another member first.', status: HttpStatus.FORBIDDEN, recoverable: false });
      }
    }

    const [user] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, member.userId))
      .limit(1);

    await db
      .delete(orgMembers)
      .where(eq(orgMembers.id, memberId));

    clearMembershipCache(member.userId, orgId);

    await this.auditWriter.write({
      orgId, actorId, action: 'team.member_removed', resourceType: 'team',
      resourceId: member.userId, resourceName: user?.email ?? null,
      metadata: { removedRole: member.role },
    });

    return { success: true };
  }

  private isRoleDemotion(oldRole: string, newRole: string): boolean {
    const hierarchy = ['owner', 'admin', 'member'];
    const oldIdx = hierarchy.indexOf(oldRole);
    const newIdx = hierarchy.indexOf(newRole);
    if (oldIdx === -1 || newIdx === -1) return false;
    return newIdx > oldIdx;
  }

  async transferOwnership(
    orgId: string,
    newOwnerId: string,
    currentOwnerId: string,
  ): Promise<{ success: boolean; transferId: string }> {
    const db = getDb();

    const [newOwnerMember] = await db
      .select()
      .from(orgMembers)
      .where(
        and(eq(orgMembers.orgId, orgId), eq(orgMembers.userId, newOwnerId)),
      )
      .limit(1);

    if (!newOwnerMember) throw new AppException({ code: 'NOT_FOUND', message: 'Target member not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    if (newOwnerMember.role !== 'admin')
      throw new AppException({ code: 'FORBIDDEN', message: 'Can only transfer ownership to an admin', status: HttpStatus.FORBIDDEN, recoverable: false });

    const undoToken = randomBytes(32).toString('hex');
    const undoExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    let transferId: string = '';

    await db.transaction(async (tx) => {
      await tx
        .update(organizations)
        .set({ ownerId: newOwnerId })
        .where(eq(organizations.id, orgId));

      await tx
        .update(orgMembers)
        .set({ role: 'owner' })
        .where(
          and(eq(orgMembers.orgId, orgId), eq(orgMembers.userId, newOwnerId)),
        );

      await tx
        .update(orgMembers)
        .set({ role: 'admin' })
        .where(
          and(
            eq(orgMembers.orgId, orgId),
            eq(orgMembers.userId, currentOwnerId),
          ),
        );

      const [transfer] = await tx
        .insert(ownershipTransfers)
        .values({
          orgId,
          fromUserId: currentOwnerId,
          toUserId: newOwnerId,
          status: 'completed',
          undoToken,
          undoExpiresAt,
        })
        .returning({ id: ownershipTransfers.id });
      transferId = transfer.id;
    });

    clearMembershipCache(currentOwnerId, orgId);
    clearMembershipCache(newOwnerId, orgId);

    const [oldOwnerUser] = await db
      .select({ email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, currentOwnerId))
      .limit(1);

    const [newOwnerUser] = await db
      .select({ email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, newOwnerId))
      .limit(1);

    const [org] = await db
      .select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    const undoUrl = `${appConfig.frontendUrl}/transfer-undo?token=${undoToken}`;

    await this.notificationsService.notify({
      orgId,
      category: 'ownership_transfer',
      title: `Ownership transferred to ${newOwnerUser?.name ?? newOwnerUser?.email ?? 'another admin'}`,
      body: `You transferred ownership of ${org?.name ?? 'your organization'}. You are now an admin. You can undo this within 24 hours.`,
      actionUrl: undoUrl,
      resourceType: 'organization',
      resourceId: orgId,
      severity: 'warning',
      recipients: [{ userId: currentOwnerId, email: oldOwnerUser?.email ?? '', role: 'admin', reason: 'owner' }],
      emailTemplateId: 'transfer-complete-old-owner',
      emailSubject: `Ownership of ${org?.name ?? 'your organization'} has been transferred`,
      emailData: {
        orgName: org?.name ?? 'your organization',
        newOwnerName: newOwnerUser?.name ?? newOwnerUser?.email ?? 'another admin',
        undoUrl,
      },
    });

    await this.notificationsService.notify({
      orgId,
      category: 'ownership_transfer',
      title: `You are now the owner of ${org?.name ?? 'this organization'}`,
      body: `${oldOwnerUser?.name ?? oldOwnerUser?.email ?? 'The previous owner'} transferred ownership to you. You now have full control.`,
      actionUrl: `${appConfig.frontendUrl}/settings?tab=danger`,
      resourceType: 'organization',
      resourceId: orgId,
      severity: 'info',
      recipients: [{ userId: newOwnerId, email: newOwnerUser?.email ?? '', role: 'owner', reason: 'new_owner' }],
      emailTemplateId: 'transfer-complete-new-owner',
      emailSubject: `You are now the owner of ${org?.name ?? 'this organization'} on TinyOps`,
      emailData: {
        orgName: org?.name ?? 'this organization',
        oldOwnerName: oldOwnerUser?.name ?? oldOwnerUser?.email ?? 'The previous owner',
        settingsUrl: `${appConfig.frontendUrl}/settings?tab=danger`,
      },
    });

    await this.billingService.updateCustomerEmail(orgId, newOwnerUser?.email ?? '');

    await this.auditWriter.write({
      orgId, actorId: currentOwnerId, action: 'team.member_role_changed', resourceType: 'team',
      resourceId: newOwnerId, resourceName: null,
      metadata: { type: 'ownership_transfer', transferId, before: { role: 'admin' }, after: { role: 'owner' } },
    });

    return { success: true, transferId };
  }

  async listAdmins(orgId: string) {
    const db = getDb();
    const rows = await db
      .select({
        userId: orgMembers.userId,
        name: users.name,
        email: users.email,
        avatarUrl: users.avatarUrl,
        memberSince: orgMembers.createdAt,
      })
      .from(orgMembers)
      .innerJoin(users, eq(orgMembers.userId, users.id))
      .where(and(eq(orgMembers.orgId, orgId), eq(orgMembers.role, 'admin')))
      .limit(200);

    return {
      admins: rows.map((r) => ({
        userId: r.userId,
        name: r.name ?? r.email,
        email: r.email,
        avatarUrl: r.avatarUrl,
        memberSince: r.memberSince?.toISOString() ?? null,
      })),
    };
  }

  async undoTransfer(undoToken: string): Promise<{ success: boolean; orgName: string; blockedAttempts: number }> {
    const db = getDb();

    const [existing] = await db
      .select()
      .from(ownershipTransfers)
      .where(eq(ownershipTransfers.undoToken, undoToken))
      .limit(1);

    if (!existing) throw new AppException({ code: 'NOT_FOUND', message: 'Invalid undo token', status: HttpStatus.BAD_REQUEST, recoverable: false });
    if (existing.status === 'undone') throw new AppException({ code: 'CONFLICT', message: 'Transfer already reversed', status: HttpStatus.CONFLICT, recoverable: false });
    if (existing.undoExpiresAt) {
      const gracePeriodMs = await this.getAccumulatedLockoutGrace(undoToken);
      const effectiveExpiry = new Date(existing.undoExpiresAt.getTime() + gracePeriodMs);
      if (effectiveExpiry < new Date()) {
        throw new AppException({ code: 'GONE', message: 'Undo window has expired', status: HttpStatus.GONE, recoverable: false });
      }
    }

    const transfer = await db.transaction(async (tx) => {
      const [claimed] = await tx
        .update(ownershipTransfers)
        .set({ status: 'undone', undoneAt: new Date() })
        .where(
          and(
            eq(ownershipTransfers.id, existing.id),
            eq(ownershipTransfers.status, 'completed'),
          ),
        )
        .returning();

      if (!claimed) throw new Error('Transfer already processed');

      await tx
        .update(organizations)
        .set({ ownerId: claimed.fromUserId })
        .where(eq(organizations.id, claimed.orgId));

      await tx
        .update(orgMembers)
        .set({ role: 'owner' })
        .where(
          and(eq(orgMembers.orgId, claimed.orgId), eq(orgMembers.userId, claimed.fromUserId)),
        );

      await tx
        .update(orgMembers)
        .set({ role: 'admin' })
        .where(
          and(eq(orgMembers.orgId, claimed.orgId), eq(orgMembers.userId, claimed.toUserId)),
        );

      return claimed;
    });

    clearMembershipCache(transfer.fromUserId, transfer.orgId);
    clearMembershipCache(transfer.toUserId, transfer.orgId);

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

    const [toUser] = await db
      .select({ email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, transfer.toUserId))
      .limit(1);

    const orgName = org?.name ?? 'your organization';

    await this.notificationsService.notify({
      orgId: transfer.orgId,
      category: 'ownership_transfer',
      title: `Ownership transfer of ${orgName} has been reversed`,
      body: `${fromUser?.name ?? fromUser?.email ?? 'The original owner'} is the owner again.`,
      actionUrl: `${appConfig.frontendUrl}/settings?tab=danger`,
      resourceType: 'organization',
      resourceId: transfer.orgId,
      severity: 'info',
      recipients: [
        { userId: transfer.fromUserId, email: fromUser?.email ?? '', role: 'owner', reason: 'owner' },
        { userId: transfer.toUserId, email: toUser?.email ?? '', role: 'admin', reason: 'affected' },
      ],
      emailTemplateId: 'transfer-undone',
      emailSubject: `Ownership transfer of ${orgName} has been reversed`,
      emailData: { orgName, ownerName: fromUser?.name ?? fromUser?.email ?? 'The original owner' },
    });

    await this.billingService.updateCustomerEmail(transfer.orgId, fromUser?.email ?? '');

    await this.auditWriter.write({
      orgId: transfer.orgId, actorId: transfer.fromUserId, action: 'team.member_role_changed', resourceType: 'team',
      resourceId: transfer.toUserId, resourceName: null,
      metadata: { type: 'ownership_transfer_undo', transferId: transfer.id },
    });

    const blockedAttempts = await this.getBlockedAttemptCount(undoToken);
    return { success: true, orgName, blockedAttempts };
  }

  async getUndoInfo(undoToken: string) {
    const db = getDb();
    const [transfer] = await db
      .select()
      .from(ownershipTransfers)
      .where(eq(ownershipTransfers.undoToken, undoToken))
      .limit(1);

    if (!transfer) throw new AppException({ code: 'NOT_FOUND', message: 'Invalid undo token', status: HttpStatus.NOT_FOUND, recoverable: false });

    const [fromUser] = await db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, transfer.fromUserId)).limit(1);
    const [toUser] = await db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, transfer.toUserId)).limit(1);
    const [org] = await db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, transfer.orgId)).limit(1);

    const gracePeriodMs = await this.getAccumulatedLockoutGrace(undoToken);
    const effectiveExpiresAt = transfer.undoExpiresAt
      ? new Date(transfer.undoExpiresAt.getTime() + gracePeriodMs)
      : null;

    return {
      orgName: org?.name ?? 'Unknown organization',
      fromUserName: fromUser?.name ?? fromUser?.email ?? 'Unknown',
      toUserName: toUser?.name ?? toUser?.email ?? 'Unknown',
      createdAt: transfer.createdAt?.toISOString() ?? '',
      expiresAt: effectiveExpiresAt?.toISOString() ?? '',
      status: transfer.status,
    };
  }

  async getActivity(orgId: string, options: { since?: Date; pageSize?: number; filter?: string }) {
    const db = getDb();
    const pageSize = options.pageSize ?? 20;
    const conditions = [eq(auditEvents.orgId, orgId)];

    if (options.since) {
      conditions.push(sql`${auditEvents.createdAt} < ${options.since.toISOString()}`);
    }

    if (options.filter && options.filter !== 'all') {
      const escaped = escapeIlike(options.filter);
      conditions.push(sql`${auditEvents.action} LIKE ${escaped + '.%'}`);
    }

    const rows = await db
      .select({
        id: auditEvents.id,
        orgId: auditEvents.orgId,
        actorId: auditEvents.actorId,
        action: auditEvents.action,
        resourceType: auditEvents.resourceType,
        resourceId: auditEvents.resourceId,
        resourceName: auditEvents.resourceName,
        metadata: auditEvents.metadata,
        createdAt: auditEvents.createdAt,
        actorName: users.name,
        actorEmail: users.email,
      })
      .from(auditEvents)
      .innerJoin(users, eq(auditEvents.actorId, users.id))
      .where(and(...conditions))
      .orderBy(desc(auditEvents.createdAt))
      .limit(pageSize + 1);

    const hasMore = rows.length > pageSize;
    const data = hasMore ? rows.slice(0, pageSize) : rows;
    const nextCursor = hasMore && data.length > 0
      ? (data[data.length - 1].createdAt as Date).toISOString()
      : null;

    return { data, hasMore, nextCursor };
  }

  async searchAuditLog(orgId: string, filters: {
    page: number;
    pageSize: number;
    action?: string;
    actorId?: string;
    resourceType?: string;
    from?: Date;
    to?: Date;
    search?: string;
  }) {
    const db = getDb();
    const conditions = [eq(auditEvents.orgId, orgId)];

    if (filters.action) conditions.push(eq(auditEvents.action, filters.action));
    if (filters.actorId) conditions.push(eq(auditEvents.actorId, filters.actorId));
    if (filters.resourceType) conditions.push(eq(auditEvents.resourceType, filters.resourceType));
    if (filters.from) conditions.push(sql`${auditEvents.createdAt} >= ${filters.from.toISOString()}`);
    if (filters.to) conditions.push(sql`${auditEvents.createdAt} <= ${filters.to.toISOString()}`);
    if (filters.search) {
      const escaped = escapeIlike(filters.search);
      conditions.push(sql`${auditEvents.resourceName} ILIKE ${'%' + escaped + '%'}`);
    }

    const offset = (filters.page - 1) * filters.pageSize;

    const rows = await db
      .select({
        id: auditEvents.id,
        orgId: auditEvents.orgId,
        actorId: auditEvents.actorId,
        action: auditEvents.action,
        resourceType: auditEvents.resourceType,
        resourceId: auditEvents.resourceId,
        resourceName: auditEvents.resourceName,
        metadata: auditEvents.metadata,
        createdAt: auditEvents.createdAt,
        actorName: users.name,
        actorEmail: users.email,
      })
      .from(auditEvents)
      .innerJoin(users, eq(auditEvents.actorId, users.id))
      .where(and(...conditions))
      .orderBy(desc(auditEvents.createdAt))
      .limit(filters.pageSize)
      .offset(offset);

    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(auditEvents)
      .where(and(...conditions));

    return { data: rows, total: count, page: filters.page, pageSize: filters.pageSize };
  }

  async exportAuditLog(orgId: string, filters: {
    action?: string;
    actorId?: string;
    resourceType?: string;
    from?: Date;
    to?: Date;
  }) {
    const db = getDb();
    const conditions = [eq(auditEvents.orgId, orgId)];

    if (filters.action) conditions.push(eq(auditEvents.action, filters.action));
    if (filters.actorId) conditions.push(eq(auditEvents.actorId, filters.actorId));
    if (filters.resourceType) conditions.push(eq(auditEvents.resourceType, filters.resourceType));
    if (filters.from) conditions.push(sql`${auditEvents.createdAt} >= ${filters.from.toISOString()}`);
    if (filters.to) conditions.push(sql`${auditEvents.createdAt} <= ${filters.to.toISOString()}`);

    const rows = await db
      .select({
        createdAt: auditEvents.createdAt,
        action: auditEvents.action,
        resourceType: auditEvents.resourceType,
        resourceName: auditEvents.resourceName,
        actorName: users.name,
        actorEmail: users.email,
        metadata: auditEvents.metadata,
      })
      .from(auditEvents)
      .innerJoin(users, eq(auditEvents.actorId, users.id))
      .where(and(...conditions))
      .orderBy(desc(auditEvents.createdAt))
      .limit(10000);

    const header = 'Timestamp,Actor,Action,Resource Type,Resource Name,Details';
    const sanitize = (val: string) => {
      let s = val.replace(/"/g, '""');
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
      return s;
    };
    const csvRows = rows.map((r) => {
      const ts = r.createdAt ? new Date(r.createdAt).toISOString() : '';
      const actor = sanitize(r.actorName ?? r.actorEmail ?? '');
      const details = sanitize(r.metadata ? JSON.stringify(r.metadata) : '');
      return `${ts},"${actor}","${sanitize(r.action)}","${sanitize(r.resourceType)}","${sanitize(r.resourceName ?? '')}","${details}"`;
    });

    return { csv: [header, ...csvRows].join('\n') };
  }

  async getAuditHealth(orgId: string) {
    const db = getDb();
    const thirtyDaysAgo = new Date(Date.now() - 30 * TIME_MS.ONE_DAY).toISOString();

    const [{ totalEvents }] = await db
      .select({ totalEvents: sql<number>`count(*)::int` })
      .from(auditEvents)
      .where(and(
        eq(auditEvents.orgId, orgId),
        sql`${auditEvents.createdAt} >= ${thirtyDaysAgo}`,
      ));

    const [{ failedCount }] = await db
      .select({ failedCount: sql<number>`count(*)::int` })
      .from(failedAuditEvents)
      .where(and(
        eq(failedAuditEvents.orgId, orgId),
        sql`${failedAuditEvents.createdAt} >= ${thirtyDaysAgo}`,
      ));

    const totalAttempted = totalEvents + failedCount;
    const coverage = totalAttempted > 0
      ? Math.max(0, Math.round((totalEvents / totalAttempted) * 1000) / 10)
      : 100;

    return {
      status: failedCount === 0 ? 'healthy' : 'degraded',
      totalEvents,
      failedCount,
      coverage,
      period: '30d',
    };
  }

  async getFailedAuditEvents(orgId: string) {
    const db = getDb();
    const rows = await db
      .select()
      .from(failedAuditEvents)
      .where(eq(failedAuditEvents.orgId, orgId))
      .orderBy(desc(failedAuditEvents.createdAt))
      .limit(50);

    return rows;
  }

  async getApprovalSettings(orgId: string) {
    const db = getDb();
    const [org] = await db
      .select({ approvalSettings: organizations.approvalSettings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    const raw = org?.approvalSettings;
    if (raw === null || raw === undefined) return null;

    if (typeof raw !== 'object' || Array.isArray(raw)) {
      log.error({ orgId, raw }, 'approvalSettings JSONB corrupt — falling back to restrictive default');
      this.notifyApprovalSettingsRepaired(orgId, raw);
      return { requireApproval: true };
    }

    const settings = raw as Record<string, unknown>;
    const validated: Record<string, unknown> = {};
    let wasRepaired = false;

    if ('requireApproval' in settings) {
      if (typeof settings.requireApproval === 'boolean') {
        validated.requireApproval = settings.requireApproval;
      } else {
        wasRepaired = true;
        validated.requireApproval = true;
      }
    }

    if ('approvalActions' in settings) {
      if (Array.isArray(settings.approvalActions) && settings.approvalActions.every((a) => typeof a === 'string')) {
        validated.approvalActions = settings.approvalActions;
      } else {
        wasRepaired = true;
      }
    }

    if ('expiryHours' in settings) {
      if (typeof settings.expiryHours === 'number' && Number.isFinite(settings.expiryHours)) {
        validated.expiryHours = settings.expiryHours;
      } else {
        wasRepaired = true;
      }
    }

    if (wasRepaired) {
      log.error({ orgId, raw, validated }, 'approvalSettings had invalid field types — using validated values');
      this.notifyApprovalSettingsRepaired(orgId, raw);
    }

    return Object.keys(validated).length > 0 ? validated : null;
  }

  private notifyApprovalSettingsRepaired(orgId: string, previousValue: unknown): void {
    this.recipientResolver.resolve(orgId, 'security').then((recipients) => {
      return this.notificationsService.notify({
        orgId,
        category: 'security',
        title: 'Approval settings auto-repaired',
        body: `Your approval workflow configuration contained invalid data. Only the corrupted fields were corrected — valid settings were preserved. This was caused by a data formatting issue, not a security breach. Check Settings to review current values. Previous raw value: ${JSON.stringify(previousValue)}.`,
        actionUrl: '/settings?tab=team',
        resourceType: 'approval_settings',
        resourceId: `approval-repair:${orgId}`,
        severity: 'warning',
        recipients,
        suppressionKey: `approval-repair:${orgId}`,
        suppressionWindowMs: 24 * 60 * 60 * 1000,
      });
    }).catch((err) => {
      log.error({ err, orgId }, 'Failed to send approval-repair notification');
    });
  }

  async updateApprovalSettings(orgId: string, settings: Record<string, unknown>) {
    const db = getDb();
    await db
      .update(organizations)
      .set({ approvalSettings: settings, updatedAt: new Date() })
      .where(eq(organizations.id, orgId));
    return settings;
  }

  private async getMemberAndInviteCount(orgId: string): Promise<number> {
    const db = getDb();
    const [{ count: memberCount }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(orgMembers)
      .where(eq(orgMembers.orgId, orgId));

    const [{ count: inviteCount }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(teamInvitations)
      .where(
        and(
          eq(teamInvitations.orgId, orgId),
          eq(teamInvitations.status, 'pending'),
          gt(teamInvitations.expiresAt, new Date()),
        ),
      );

    return memberCount + inviteCount;
  }

  private async getAccumulatedLockoutGrace(undoToken: string): Promise<number> {
    const tokenHash = createHash('sha256').update(undoToken).digest('hex').slice(0, 16);
    const graceKey = `transfer-undo:grace:${tokenHash}`;
    if (!this.redis) return 0;
    try {
      const grace = parseInt(await this.redis.get(graceKey) ?? '0', 10);
      return Number.isNaN(grace) ? 0 : Math.min(grace, MAX_GRACE_MS);
    } catch (err) {
      log.warn({ err, tokenHash }, 'Failed to read grace period from Redis');
      return 0;
    }
  }

  private async getBlockedAttemptCount(undoToken: string): Promise<number> {
    const tokenHash = createHash('sha256').update(undoToken).digest('hex').slice(0, 16);
    const key = `throttle:transfer-undo:blocked:${tokenHash}`;
    if (!this.redis) return 0;
    try {
      const count = parseInt(await this.redis.get(key) ?? '0', 10);
      return Number.isNaN(count) ? 0 : count;
    } catch (err) {
      log.warn({ err, tokenHash }, 'Failed to read blocked count from Redis');
      return 0;
    }
  }
}
