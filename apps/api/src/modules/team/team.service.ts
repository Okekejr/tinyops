import {
  Injectable,
  HttpStatus,
} from '@nestjs/common';
import { AppException } from '../../common/app-exception';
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
} from '@tinyops/db';
import { eq, and, desc, sql, gt } from 'drizzle-orm';
import { randomBytes } from 'crypto';
import { PLAN_LIMITS, type PlanType } from '@tinyops/shared';
import { AuditWriterService } from '../../common/services/audit-writer.service';
import { NotificationsService } from '../notifications/notifications.service';
import { appConfig } from '../../common/app-config';

const INVITATION_EXPIRY_DAYS = 7;
const ALLOWED_INVITE_ROLES = ['member', 'admin'] as const;

@Injectable()
export class TeamService {
  constructor(
    private readonly auditWriter: AuditWriterService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async listMembers(orgId: string) {
    const db = getDb();
    const rows = await db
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
      .where(eq(orgMembers.orgId, orgId))
      .orderBy(orgMembers.createdAt);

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
      .select()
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
      .select()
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
      .select()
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
      .select()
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
      .select()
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

  async acceptInvitation(token: string, userId: string, userEmail: string) {
    const db = getDb();
    const [invitation] = await db
      .select()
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

    await this.auditWriter.write({
      orgId, actorId, action: 'team.member_role_changed', resourceType: 'team',
      resourceId: member.userId, resourceName: null,
      metadata: { before: { role: oldRole }, after: { role: newRole } },
    });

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

    await this.auditWriter.write({
      orgId, actorId, action: 'team.member_removed', resourceType: 'team',
      resourceId: member.userId, resourceName: user?.email ?? null,
      metadata: { removedRole: member.role },
    });

    return { success: true };
  }

  async transferOwnership(
    orgId: string,
    newOwnerId: string,
    currentOwnerId: string,
  ) {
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
    });

    await this.auditWriter.write({
      orgId, actorId: currentOwnerId, action: 'team.member_role_changed', resourceType: 'team',
      resourceId: newOwnerId, resourceName: null,
      metadata: { type: 'ownership_transfer', before: { role: 'admin' }, after: { role: 'owner' } },
    });

    return { success: true };
  }

  async getActivity(orgId: string, options: { since?: Date; pageSize?: number; filter?: string }) {
    const db = getDb();
    const pageSize = options.pageSize ?? 20;
    const conditions = [eq(auditEvents.orgId, orgId)];

    if (options.since) {
      conditions.push(sql`${auditEvents.createdAt} < ${options.since.toISOString()}`);
    }

    if (options.filter && options.filter !== 'all') {
      conditions.push(sql`${auditEvents.action} LIKE ${options.filter + '.%'}`);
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
    if (filters.search) conditions.push(sql`${auditEvents.resourceName} ILIKE ${'%' + filters.search + '%'}`);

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
    const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000).toISOString();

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
    return (org?.approvalSettings as Record<string, unknown>) ?? null;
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

}
