import {
  Injectable,
  HttpStatus,
} from '@nestjs/common';
import { AppException } from '../../common/app-exception';
import { logger } from '../../common/logger';

const log = logger.child({ service: 'ApprovalsService' });
import {
  getDb,
  approvals,
  approvalResponses,
  rules,
  orgMembers,
} from '@tinyops/db';
import { eq, and, desc, sql, lt } from 'drizzle-orm';
import { RulesService } from '../rules/rules.service';
import { AuditWriterService } from '../../common/services/audit-writer.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RecipientResolver } from '../notifications/recipient-resolver';
import { appConfig } from '../../common/app-config';

const APPROVAL_EXPIRY_HOURS = 72;

@Injectable()
export class ApprovalsService {
  constructor(
    private readonly rulesService: RulesService,
    private readonly auditWriter: AuditWriterService,
    private readonly notificationsService: NotificationsService,
    private readonly recipientResolver: RecipientResolver,
  ) {}

  async requestApproval(input: {
    orgId: string;
    ruleId: string;
    requestedBy: string;
    actionType: string;
    notes?: string;
  }) {
    const db = getDb();

    const rule = await this.rulesService.findByIdAndOrg(input.ruleId, input.orgId);
    if (!rule) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const expiresAt = new Date(Date.now() + APPROVAL_EXPIRY_HOURS * 60 * 60 * 1000);

    const [approval] = await db
      .insert(approvals)
      .values({
        orgId: input.orgId,
        ruleId: input.ruleId,
        requestedBy: input.requestedBy,
        actionType: input.actionType,
        notes: input.notes,
        ruleSnapshot: {
          name: rule.name,
          mode: rule.mode,
          yamlSource: rule.yamlSource,
        },
        expiresAt,
      })
      .returning();

    await this.auditWriter.write({
      orgId: input.orgId, actorId: input.requestedBy, action: 'approval.requested', resourceType: 'approval',
      resourceId: approval.id, resourceName: rule.name,
      metadata: { actionType: input.actionType, ruleId: input.ruleId, ruleName: rule.name },
    });

    this.notificationsService.notify({
      orgId: input.orgId,
      category: 'approvals',
      title: `Approval requested: ${rule.name}`,
      body: `Action: ${input.actionType}`,
      actionUrl: `${appConfig.frontendUrl}/approvals/${approval.id}`,
      resourceType: 'approval',
      resourceId: approval.id,
      severity: 'warning',
      recipients: await this.recipientResolver.resolve(input.orgId, 'approvals'),
      emailTemplateId: 'approval-request',
      emailSubject: `Approval requested: ${rule.name}`,
      emailData: {
        requesterName: 'A team member',
        ruleName: rule.name,
        repoName: '',
        triggerEvent: input.actionType,
        requestedAt: new Date().toLocaleString('en-US'),
        notes: input.notes,
        expiryHours: APPROVAL_EXPIRY_HOURS,
        approvalId: approval.id,
        appUrl: appConfig.frontendUrl,
      },
    }).catch((error) => log.warn({ error: String(error) }, 'Failed to send approval notification'));

    return approval;
  }

  async approve(approvalId: string, orgId: string, responderId: string, comment?: string) {
    const db = getDb();

    // Pre-check: self-approval and expiry (immutable fields — no TOCTOU risk)
    const [existing] = await db
      .select()
      .from(approvals)
      .where(and(eq(approvals.id, approvalId), eq(approvals.orgId, orgId)))
      .limit(1);

    if (!existing) throw new AppException({ code: 'NOT_FOUND', message: 'Approval not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    if (existing.expiresAt < new Date()) throw new AppException({ code: 'VALIDATION_FAILED', message: 'Approval has expired', status: HttpStatus.BAD_REQUEST });
    if (existing.requestedBy === responderId) throw new AppException({ code: 'FORBIDDEN', message: 'Cannot approve your own request', status: HttpStatus.FORBIDDEN, recoverable: false });

    // Atomic status check — prevents double-approval TOCTOU race
    const [locked] = await db
      .update(approvals)
      .set({ status: 'processing' })
      .where(and(
        eq(approvals.id, approvalId),
        eq(approvals.orgId, orgId),
        eq(approvals.status, 'pending'),
      ))
      .returning();

    if (!locked) throw new AppException({ code: 'VALIDATION_FAILED', message: 'Approval is not pending', status: HttpStatus.BAD_REQUEST });

    await db.insert(approvalResponses).values({
      approvalId,
      responderId,
      decision: 'approved',
      comment,
    });

    let executedAt: Date | null = null;
    let finalStatus = 'approved';
    let executionError: string | undefined;

    try {
      if (existing.executedAt) {
        executedAt = existing.executedAt;
      } else {
        await this.executeApprovedAction(existing);
        executedAt = new Date();
      }
    } catch (err) {
      finalStatus = 'approved_execution_failed';
      log.error(
        { err, approvalId, orgId: existing.orgId, ruleId: existing.ruleId, actionType: existing.actionType },
        'Approval execution failed',
      );
      executionError = err instanceof Error ? err.message : String(err);
    }

    const [updated] = await db
      .update(approvals)
      .set({
        status: finalStatus,
        resolvedAt: new Date(),
        resolvedBy: responderId,
        executedAt,
        ...(executionError && {
          ruleSnapshot: { ...(existing.ruleSnapshot as any), executionError },
        }),
      })
      .where(eq(approvals.id, approvalId))
      .returning();

    await this.auditWriter.write({
      orgId: existing.orgId, actorId: responderId, action: 'approval.approved', resourceType: 'approval',
      resourceId: approvalId, resourceName: null,
      metadata: { actionType: existing.actionType, ruleId: existing.ruleId, executionStatus: finalStatus, executionError },
    });

    const ruleName = (existing.ruleSnapshot as any)?.name ?? 'a rule';
    if (finalStatus === 'approved_execution_failed') {
      this.notificationsService.notify({
        orgId: existing.orgId,
        category: 'approvals',
        title: `Action failed: ${ruleName}`,
        body: `Your request was approved. The triggered action failed: ${executionError ?? 'Unknown error.'}`,
        actionUrl: `${appConfig.frontendUrl}/approvals?tab=history&status=approved_execution_failed`,
        resourceType: 'approval',
        resourceId: approvalId,
        severity: 'danger',
        recipients: [{ userId: existing.requestedBy, email: '', role: 'requester' }],
        emailTemplateId: 'approval-response',
        emailSubject: `Action failed: ${ruleName}`,
        emailData: {
          status: 'approved',
          ruleName,
          responderName: 'A team member',
          respondedAt: new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
          executionStatus: 'failed',
          approvalId,
          appUrl: appConfig.frontendUrl,
        },
      }).catch((error) => log.warn({ error: String(error) }, 'Failed to send execution failure notification'));
    } else if (finalStatus === 'approved') {
      this.notificationsService.notify({
        orgId: existing.orgId,
        category: 'approvals',
        title: `Approved: ${ruleName}`,
        body: `Your approval request was approved.`,
        actionUrl: `${appConfig.frontendUrl}/approvals/${approvalId}`,
        resourceType: 'approval',
        resourceId: approvalId,
        severity: 'success',
        recipients: [{ userId: existing.requestedBy, email: '', role: 'requester' }],
        emailTemplateId: 'approval-response',
        emailSubject: `Approved: ${ruleName}`,
        emailData: {
          status: 'approved',
          ruleName,
          responderName: 'A team member',
          respondedAt: new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
          executionStatus: 'success',
          approvalId,
          appUrl: appConfig.frontendUrl,
        },
      }).catch((error) => log.warn({ error: String(error) }, 'Failed to send approval notification'));
    } else {
      log.warn({ finalStatus, approvalId }, 'Unexpected approval status after execution');
    }

    return updated;
  }

  async deny(approvalId: string, orgId: string, responderId: string, comment?: string) {
    const db = getDb();

    // Atomic status check — prevents race with concurrent approve/deny
    const [locked] = await db
      .update(approvals)
      .set({
        status: 'denied',
        resolvedAt: new Date(),
        resolvedBy: responderId,
      })
      .where(and(
        eq(approvals.id, approvalId),
        eq(approvals.orgId, orgId),
        eq(approvals.status, 'pending'),
      ))
      .returning();

    if (!locked) {
      const [existing] = await db
        .select()
        .from(approvals)
        .where(and(eq(approvals.id, approvalId), eq(approvals.orgId, orgId)))
        .limit(1);
      if (!existing) throw new AppException({ code: 'NOT_FOUND', message: 'Approval not found', status: HttpStatus.NOT_FOUND, recoverable: false });
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Approval is not pending', status: HttpStatus.BAD_REQUEST });
    }

    await db.insert(approvalResponses).values({
      approvalId,
      responderId,
      decision: 'denied',
      comment,
    });

    const updated = locked;

    await this.auditWriter.write({
      orgId: locked.orgId, actorId: responderId, action: 'approval.denied', resourceType: 'approval',
      resourceId: approvalId, resourceName: null,
      metadata: { actionType: locked.actionType, ruleId: locked.ruleId, reason: comment },
    });

    const deniedRuleName = (locked.ruleSnapshot as any)?.name ?? 'a rule';
    this.notificationsService.notify({
      orgId: locked.orgId,
      category: 'approvals',
      title: `Denied: ${deniedRuleName}`,
      body: comment ? `Reason: ${comment}` : 'Your approval request was denied.',
      actionUrl: `${appConfig.frontendUrl}/approvals/${approvalId}`,
      resourceType: 'approval',
      resourceId: approvalId,
      severity: 'danger',
      recipients: [{ userId: locked.requestedBy, email: '', role: 'requester' }],
      emailTemplateId: 'approval-response',
      emailSubject: `Denied: ${deniedRuleName}`,
      emailData: {
        status: 'denied' as const,
        ruleName: deniedRuleName,
        responderName: 'A team member',
        respondedAt: new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
        comment,
        executionStatus: undefined,
        approvalId,
        appUrl: appConfig.frontendUrl,
      },
    }).catch((error) => log.warn({ error: String(error) }, 'Failed to send approval notification'));

    return updated;
  }

  async retryExecution(approvalId: string, orgId: string, actorId: string) {
    const db = getDb();

    const [claimed] = await db
      .update(approvals)
      .set({ status: 'approved_execution_failed' })
      .where(
        and(
          eq(approvals.id, approvalId),
          eq(approvals.orgId, orgId),
          eq(approvals.status, 'approved_execution_failed'),
        ),
      )
      .returning();

    if (!claimed) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Approval not found or already being retried',
        status: HttpStatus.BAD_REQUEST,
      });
    }

    try {
      await this.executeApprovedAction(claimed);
      const [updated] = await db
        .update(approvals)
        .set({ status: 'approved', executedAt: new Date() })
        .where(eq(approvals.id, approvalId))
        .returning();
      return updated;
    } catch (error) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: `Retry failed: ${(error as Error).message}`,
        status: HttpStatus.BAD_REQUEST,
      });
    }
  }

  async listByOrg(orgId: string, status?: string, page = 1, pageSize = 20) {
    const db = getDb();
    const offset = (page - 1) * pageSize;

    const conditions = [eq(approvals.orgId, orgId)];
    if (status) conditions.push(eq(approvals.status, status));

    const data = await db
      .select()
      .from(approvals)
      .where(and(...conditions))
      .orderBy(desc(approvals.createdAt))
      .limit(pageSize)
      .offset(offset);

    return { data, page, pageSize };
  }

  async findById(id: string, orgId: string) {
    const db = getDb();
    const [approval] = await db
      .select()
      .from(approvals)
      .where(and(eq(approvals.id, id), eq(approvals.orgId, orgId)))
      .limit(1);
    if (!approval) throw new AppException({ code: 'NOT_FOUND', message: 'Approval not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const responses = await db
      .select()
      .from(approvalResponses)
      .where(eq(approvalResponses.approvalId, id))
      .orderBy(approvalResponses.createdAt);

    return { ...approval, responses };
  }

  async getPendingForRule(ruleId: string, orgId: string) {
    const db = getDb();
    const [pending] = await db
      .select()
      .from(approvals)
      .where(
        and(
          eq(approvals.ruleId, ruleId),
          eq(approvals.orgId, orgId),
          eq(approvals.status, 'pending'),
        ),
      )
      .limit(1);
    return pending ?? null;
  }

  async getPendingCount(orgId: string): Promise<number> {
    const db = getDb();
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(approvals)
      .where(
        and(
          eq(approvals.orgId, orgId),
          eq(approvals.status, 'pending'),
        ),
      );
    return count;
  }

  async expirePendingApprovals() {
    const db = getDb();
    const expired = await db
      .update(approvals)
      .set({ status: 'expired', resolvedAt: new Date() })
      .where(
        and(
          eq(approvals.status, 'pending'),
          lt(approvals.expiresAt, new Date()),
        ),
      )
      .returning();
    return expired.length;
  }

  private async executeApprovedAction(approval: {
    orgId: string;
    ruleId: string;
    actionType: string;
  }) {
    if (approval.actionType === 'enable_production_rule') {
      await this.rulesService.setMode(approval.ruleId, approval.orgId, 'live');
    }
  }

}
