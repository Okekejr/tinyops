import {
  Injectable,
  HttpStatus,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AppException } from '../../common/app-exception';
import { logger } from '../../common/logger';

const log = logger.child({ service: 'ApprovalsService' });
import {
  getDb,
  approvals,
  approvalResponses,
  rules,
  orgMembers,
  users,
} from '@tinyops/db';
import { eq, and, desc, sql, lt, gt, inArray } from 'drizzle-orm';
import { classifyRetryError } from './classify-retry-error';
import { RulesService } from '../rules/rules.service';
import { AuditWriterService } from '../../common/services/audit-writer.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RecipientResolver } from '../notifications/recipient-resolver';
import { appConfig } from '../../common/app-config';
import { SYSTEM_USER_ID } from '@tinyops/shared';

const APPROVAL_EXPIRY_HOURS = 72;

@Injectable()
export class ApprovalsService {
  private static readonly MAX_RETRIES = 3;
  private static readonly RETRY_STALE_MINUTES = 15;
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

    const requesterName = await this.resolveUserName(input.requestedBy);

    this.notificationsService.notify({
      orgId: input.orgId,
      category: 'approvals',
      title: `Approval requested: ${rule.name}`,
      body: `${requesterName} requested approval for: ${input.actionType}`,
      actionUrl: `${appConfig.frontendUrl}/approvals/${approval.id}`,
      resourceType: 'approval',
      resourceId: approval.id,
      severity: 'warning',
      recipients: await this.recipientResolver.resolve(input.orgId, 'approvals'),
      emailTemplateId: 'approval-request',
      emailSubject: `Approval requested: ${rule.name}`,
      emailData: {
        requesterName,
        ruleName: rule.name,
        repoName: '',
        triggerEvent: input.actionType,
        requestedAt: new Date().toLocaleString('en-US'),
        notes: input.notes,
        expiryHours: APPROVAL_EXPIRY_HOURS,
        approvalId: approval.id,
        appUrl: appConfig.frontendUrl,
      },
    }).catch((error) => log.error({ error: String(error) }, 'Failed to send approval notification'));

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
        lastError: executionError ? classifyRetryError(executionError) : null,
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
    const approverName = await this.resolveUserName(responderId);
    if (finalStatus === 'approved_execution_failed') {
      this.notificationsService.notify({
        orgId: existing.orgId,
        category: 'approvals',
        title: `Action failed: ${ruleName}`,
        body: `${approverName} approved your request, but the triggered action failed: ${executionError ?? 'Unknown error.'}`,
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
          responderName: approverName,
          respondedAt: new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
          executionStatus: 'failed',
          approvalId,
          appUrl: appConfig.frontendUrl,
        },
      }).catch((error) => log.error({ error: String(error) }, 'Failed to send execution failure notification'));
    } else if (finalStatus === 'approved') {
      this.notificationsService.notify({
        orgId: existing.orgId,
        category: 'approvals',
        title: `Approved: ${ruleName}`,
        body: `${approverName} approved your request.`,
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
          responderName: approverName,
          respondedAt: new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
          executionStatus: 'success',
          approvalId,
          appUrl: appConfig.frontendUrl,
        },
      }).catch((error) => log.error({ error: String(error) }, 'Failed to send approval notification'));
    } else {
      log.warn({ finalStatus, approvalId }, 'Unexpected approval status after execution');
    }

    return updated;
  }

  async deny(approvalId: string, orgId: string, responderId: string, comment?: string) {
    const db = getDb();

    // Atomic status + expiry check — prevents race with concurrent approve/deny and expired approvals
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
        gt(approvals.expiresAt, new Date()),
      ))
      .returning();

    if (!locked) {
      const [existing] = await db
        .select()
        .from(approvals)
        .where(and(eq(approvals.id, approvalId), eq(approvals.orgId, orgId)))
        .limit(1);
      if (!existing) throw new AppException({ code: 'NOT_FOUND', message: 'Approval not found', status: HttpStatus.NOT_FOUND, recoverable: false });
      if (existing.expiresAt < new Date()) throw new AppException({ code: 'VALIDATION_FAILED', message: 'Approval has expired', status: HttpStatus.BAD_REQUEST });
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
    const denierName = await this.resolveUserName(responderId);
    this.notificationsService.notify({
      orgId: locked.orgId,
      category: 'approvals',
      title: `Denied: ${deniedRuleName}`,
      body: `${denierName} denied your request.${comment ? ` Reason: ${comment}` : ''}`,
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
        responderName: denierName,
        respondedAt: new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
        comment,
        executionStatus: undefined,
        approvalId,
        appUrl: appConfig.frontendUrl,
      },
    }).catch((error) => log.error({ error: String(error) }, 'Failed to send approval notification'));

    return updated;
  }

  async retryExecution(approvalId: string, orgId: string, actorId: string) {
    const db = getDb();

    const [existing] = await db
      .select({
        retryCount: approvals.retryCount,
        status: approvals.status,
        expiresAt: approvals.expiresAt,
      })
      .from(approvals)
      .where(and(eq(approvals.id, approvalId), eq(approvals.orgId, orgId)))
      .limit(1);

    if (!existing) {
      throw new AppException({
        code: 'NOT_FOUND',
        message: 'Approval not found',
        status: HttpStatus.NOT_FOUND,
        recoverable: false,
      });
    }

    if (existing.status === 'retrying') {
      throw new AppException({
        code: 'CONFLICT',
        message: 'A retry is already in progress',
        status: HttpStatus.CONFLICT,
      });
    }

    if (existing.status !== 'approved_execution_failed') {
      throw new AppException({
        code: 'CONFLICT',
        message: 'Approval is not in a retryable state',
        status: HttpStatus.CONFLICT,
      });
    }

    if (existing.retryCount >= ApprovalsService.MAX_RETRIES) {
      throw new AppException({
        code: 'CONFLICT',
        message: `Maximum retry attempts (${ApprovalsService.MAX_RETRIES}) exceeded. Check your integration settings.`,
        status: HttpStatus.CONFLICT,
        recoverable: false,
      });
    }

    if (existing.expiresAt < new Date()) {
      throw new AppException({
        code: 'CONFLICT',
        message: 'This approval has expired and can no longer be retried',
        status: HttpStatus.CONFLICT,
      });
    }

    // Atomic lock — only one concurrent caller wins.
    const [claimed] = await db
      .update(approvals)
      .set({ status: 'retrying', lastRetryAt: new Date() })
      .where(
        and(
          eq(approvals.id, approvalId),
          eq(approvals.orgId, orgId),
          eq(approvals.status, 'approved_execution_failed'),
          sql`${approvals.retryCount} < ${ApprovalsService.MAX_RETRIES}`,
        ),
      )
      .returning();

    if (!claimed) {
      throw new AppException({
        code: 'CONFLICT',
        message: 'Approval is not in a retryable state or is already being retried',
        status: HttpStatus.CONFLICT,
      });
    }

    const ruleName = (claimed.ruleSnapshot as any)?.name ?? 'Unknown rule';
    const actorName = await this.resolveUserName(actorId);

    try {
      await this.executeApprovedAction(claimed);

      const [updated] = await db
        .update(approvals)
        .set({
          status: 'approved',
          executedAt: new Date(),
          retryCount: claimed.retryCount + 1,
          lastError: null,
        })
        .where(and(eq(approvals.id, approvalId), eq(approvals.status, 'retrying')))
        .returning();

      if (!updated) {
        log.warn({ approvalId }, 'Retry succeeded but row was already recovered by stale cron');
        const [corrected] = await db
          .update(approvals)
          .set({ status: 'approved', executedAt: new Date(), retryCount: claimed.retryCount + 1, lastError: null })
          .where(and(eq(approvals.id, approvalId), eq(approvals.retryCount, claimed.retryCount)))
          .returning();
        if (!corrected) {
          const [current] = await db.select().from(approvals).where(eq(approvals.id, approvalId)).limit(1);
          if (!current) {
            throw new AppException({ code: 'NOT_FOUND', message: 'Approval was deleted during retry', status: HttpStatus.NOT_FOUND, recoverable: false });
          }
          return current;
        }
        await this.auditWriter.write({
          orgId, actorId, action: 'approval.retry_succeeded', resourceType: 'approval',
          resourceId: approvalId, resourceName: (claimed.ruleSnapshot as any)?.name ?? null,
          metadata: { actionType: claimed.actionType, ruleId: claimed.ruleId, attempt: claimed.retryCount + 1, cronRecovered: true },
        }).catch((error) => log.error({ error: String(error), approvalId }, 'Failed to write cron-recovered retry audit'));
        return corrected;
      }

      await this.auditWriter.write({
        orgId, actorId, action: 'approval.retry_succeeded', resourceType: 'approval',
        resourceId: approvalId, resourceName: (claimed.ruleSnapshot as any)?.name ?? null,
        metadata: { actionType: claimed.actionType, ruleId: claimed.ruleId, attempt: claimed.retryCount + 1 },
      });

      this.notificationsService.notify({
        orgId,
        category: 'approvals',
        title: `Action completed: ${ruleName}`,
        body: 'A previous failure was retried and succeeded. Your rule is now active.',
        actionUrl: `${appConfig.frontendUrl}/approvals/${approvalId}`,
        resourceType: 'approval',
        resourceId: approvalId,
        severity: 'success',
        recipients: [{ userId: claimed.requestedBy, email: '', role: 'requester' }],
        emailTemplateId: 'approval-response',
        emailSubject: `Action completed: ${ruleName}`,
        emailData: {
          status: 'approved',
          ruleName,
          responderName: actorName,
          respondedAt: new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
          executionStatus: 'retried_success',
          approvalId,
          appUrl: appConfig.frontendUrl,
        },
        suppressionKey: `approval-retry-success:${approvalId}`,
        suppressionWindowMs: 3_600_000,
      }).catch((error) => log.error({ error: String(error) }, 'Failed to send retry success notification'));

      return updated;
    } catch (error) {
      const rawError = error instanceof Error ? error.message : String(error);
      const userFriendlyError = classifyRetryError(rawError);

      try {
        await db
          .update(approvals)
          .set({
            status: 'approved_execution_failed',
            retryCount: claimed.retryCount + 1,
            lastError: userFriendlyError,
          })
          .where(and(eq(approvals.id, approvalId), eq(approvals.status, 'retrying')));
      } catch (dbError) {
        log.error({ dbError: String(dbError), originalError: rawError, approvalId }, 'Failed to write retry failure state');
      }

      await this.auditWriter.write({
        orgId, actorId, action: 'approval.retry_failed', resourceType: 'approval',
        resourceId: approvalId, resourceName: (claimed.ruleSnapshot as any)?.name ?? null,
        metadata: { actionType: claimed.actionType, ruleId: claimed.ruleId, attempt: claimed.retryCount + 1, rawError },
      }).catch((error) => log.error({ error: String(error), approvalId }, 'Failed to write retry failure audit'));

      if (claimed.retryCount + 1 >= ApprovalsService.MAX_RETRIES) {
        this.notificationsService.notify({
          orgId,
          category: 'approvals',
          title: `Max retries reached: ${ruleName}`,
          body: `The action failed after ${ApprovalsService.MAX_RETRIES} attempts. Please check your integration settings.`,
          actionUrl: `${appConfig.frontendUrl}/settings/integrations`,
          resourceType: 'approval',
          resourceId: approvalId,
          severity: 'danger',
          recipients: await this.recipientResolver.resolve(orgId, 'approvals'),
          emailTemplateId: 'approval-response',
          emailSubject: `Action failed: ${ruleName} — max retries reached`,
          emailData: {
            status: 'approved',
            ruleName,
            responderName: 'System',
            respondedAt: new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
            executionStatus: 'max_retries_reached',
            approvalId,
            appUrl: appConfig.frontendUrl,
          },
        }).catch((err) => log.error({ error: String(err) }, 'Failed to send max-retries notification'));
      }

      throw new AppException({
        code: 'SERVICE_UNAVAILABLE',
        message: userFriendlyError,
        status: HttpStatus.BAD_GATEWAY,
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
          sql`${approvals.expiresAt} > now()`,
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
          sql`${approvals.expiresAt} > now()`,
        ),
      );
    return count;
  }

  @Cron('0 * * * *')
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

    if (expired.length === 0) return 0;

    log.info({ count: expired.length }, 'Expired pending approvals');

    const byOrg = new Map<string, typeof expired>();
    for (const approval of expired) {
      const list = byOrg.get(approval.orgId) ?? [];
      list.push(approval);
      byOrg.set(approval.orgId, list);
    }

    for (const [orgId, orgApprovals] of byOrg) {
      const approverRecipients = await this.recipientResolver.resolve(orgId, 'approvals');

      for (const approval of orgApprovals) {
        const ruleName = (approval.ruleSnapshot as any)?.name ?? 'a rule';

        this.auditWriter.write({
          orgId,
          actorId: SYSTEM_USER_ID,
          action: 'approval.auto_expired',
          resourceType: 'approval',
          resourceId: approval.id,
          resourceName: ruleName,
          metadata: {
            actionType: approval.actionType,
            ruleId: approval.ruleId,
            reason: 'expiry_timeout',
            expiryHours: APPROVAL_EXPIRY_HOURS,
          },
        }).catch((error) => log.error({ error: String(error), approvalId: approval.id }, 'Failed to write expiry audit'));

        this.notificationsService.notify({
          orgId,
          category: 'approvals',
          title: `Expired: ${ruleName}`,
          body: `Your approval request did not receive a response within ${APPROVAL_EXPIRY_HOURS} hours and has been automatically closed.`,
          actionUrl: `${appConfig.frontendUrl}/approvals?tab=history`,
          resourceType: 'approval',
          resourceId: approval.id,
          severity: 'info',
          recipients: [{ userId: approval.requestedBy, email: '', role: 'requester' }],
          emailTemplateId: 'approval-expired',
          emailSubject: `Expired: ${ruleName}`,
          emailData: {
            ruleName,
            requestedAt: new Date(approval.createdAt ?? new Date()).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
            expiredAt: new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
            expiryHours: APPROVAL_EXPIRY_HOURS,
            approvalId: approval.id,
            appUrl: appConfig.frontendUrl,
          },
        }).catch((error) => log.error({ error: String(error), approvalId: approval.id }, 'Failed to send expiry notification to requester'));
      }

      if (orgApprovals.length > 0) {
        const names = orgApprovals.map((a) => (a.ruleSnapshot as any)?.name ?? 'a rule');
        const body = orgApprovals.length === 1
          ? `"${names[0]}" expired without a response.`
          : `${orgApprovals.length} approval requests expired without a response: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}.`;

        this.notificationsService.notify({
          orgId,
          category: 'approvals',
          title: orgApprovals.length === 1 ? `Expired: ${names[0]}` : `${orgApprovals.length} approvals expired`,
          body,
          actionUrl: `${appConfig.frontendUrl}/approvals?tab=history&status=expired`,
          resourceType: 'approval',
          resourceId: orgApprovals[0].id,
          severity: 'info',
          recipients: approverRecipients,
          suppressionKey: `approver-expiry-digest:${orgId}:${new Date().toISOString().slice(0, 10)}`,
          suppressionWindowMs: 4 * 60 * 60 * 1000,
        }).catch((error) => log.error({ error: String(error), orgId }, 'Failed to send expiry digest to approvers'));
      }
    }

    return expired.length;
  }

  @Cron('30 * * * *')
  async sendExpiryReminders() {
    const db = getDb();
    const now = new Date();
    const twelveHoursFromNow = new Date(Date.now() + 12 * 60 * 60 * 1000);

    const expiringSoon = await db
      .select()
      .from(approvals)
      .where(
        and(
          eq(approvals.status, 'pending'),
          gt(approvals.expiresAt, now),
          lt(approvals.expiresAt, twelveHoursFromNow),
        ),
      );

    if (expiringSoon.length === 0) return;

    log.info({ count: expiringSoon.length }, 'Sending expiry reminder notifications');

    const byOrg = new Map<string, typeof expiringSoon>();
    for (const approval of expiringSoon) {
      const list = byOrg.get(approval.orgId) ?? [];
      list.push(approval);
      byOrg.set(approval.orgId, list);
    }

    for (const [orgId, orgApprovals] of byOrg) {
      const recipients = await this.recipientResolver.resolve(orgId, 'approvals');
      const requesterIds = [...new Set(orgApprovals.map((a) => a.requestedBy).filter(Boolean))] as string[];
      const requesterNames = await this.resolveUserNames(requesterIds);

      const standardReminders = orgApprovals.filter((a) => {
        const hoursLeft = (new Date(a.expiresAt).getTime() - now.getTime()) / 3_600_000;
        return hoursLeft > 2 && hoursLeft <= 12;
      });

      const criticalReminders = orgApprovals.filter((a) => {
        const hoursLeft = (new Date(a.expiresAt).getTime() - now.getTime()) / 3_600_000;
        return hoursLeft <= 2 && hoursLeft > 0;
      });

      for (const approval of standardReminders) {
        const ruleName = (approval.ruleSnapshot as any)?.name ?? 'a rule';
        const requesterName = (approval.requestedBy && requesterNames.get(approval.requestedBy)) ?? 'A team member';
        const hoursLeft = Math.max(1, Math.round(
          (new Date(approval.expiresAt).getTime() - Date.now()) / 3_600_000
        ));

        this.notificationsService.notify({
          orgId,
          category: 'approvals',
          title: `Expiring soon: ${ruleName}`,
          body: `${requesterName}'s request expires in ${hoursLeft} hours. Review it before it closes automatically.`,
          actionUrl: `${appConfig.frontendUrl}/approvals`,
          resourceType: 'approval',
          resourceId: approval.id,
          severity: 'warning',
          recipients,
          emailTemplateId: 'approval-reminder',
          emailSubject: `Expiring soon: ${ruleName}`,
          emailData: {
            ruleName,
            requestedAt: new Date(approval.createdAt ?? new Date()).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
            hoursRemaining: hoursLeft,
            approvalId: approval.id,
            appUrl: appConfig.frontendUrl,
          },
          suppressionKey: `expiry-reminder:${approval.id}`,
          suppressionWindowMs: 12 * 60 * 60 * 1000,
        }).catch((error) => log.error({ error: String(error), approvalId: approval.id }, 'Failed to send expiry reminder'));
      }

      for (const approval of criticalReminders) {
        const ruleName = (approval.ruleSnapshot as any)?.name ?? 'a rule';
        const requesterName = (approval.requestedBy && requesterNames.get(approval.requestedBy)) ?? 'A team member';
        const minutesLeft = Math.max(1, Math.round(
          (new Date(approval.expiresAt).getTime() - Date.now()) / 60_000
        ));

        this.notificationsService.notify({
          orgId,
          category: 'approvals',
          title: `Expires very soon: ${ruleName}`,
          body: `${requesterName}'s request expires in ${minutesLeft} minutes. Act now or it will close automatically.`,
          actionUrl: `${appConfig.frontendUrl}/approvals`,
          resourceType: 'approval',
          resourceId: approval.id,
          severity: 'danger',
          recipients,
          emailTemplateId: 'approval-reminder',
          emailSubject: `Urgent: ${ruleName} expires in ${minutesLeft} minutes`,
          emailData: {
            ruleName,
            requestedAt: new Date(approval.createdAt ?? new Date()).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
            hoursRemaining: minutesLeft < 60 ? `${minutesLeft}min` : `${Math.round(minutesLeft / 60)}h`,
            approvalId: approval.id,
            appUrl: appConfig.frontendUrl,
          },
          suppressionKey: `expiry-reminder-final:${approval.id}`,
          suppressionWindowMs: 2 * 60 * 60 * 1000,
        }).catch((error) => log.error({ error: String(error), approvalId: approval.id }, 'Failed to send final expiry reminder'));
      }
    }
  }

  async cancelApproval(approvalId: string, orgId: string, userId: string) {
    const db = getDb();

    const [cancelled] = await db
      .update(approvals)
      .set({
        status: 'cancelled',
        resolvedAt: new Date(),
        resolvedBy: userId,
      })
      .where(
        and(
          eq(approvals.id, approvalId),
          eq(approvals.orgId, orgId),
          eq(approvals.status, 'pending'),
          eq(approvals.requestedBy, userId),
        ),
      )
      .returning();

    if (!cancelled) {
      const [existing] = await db
        .select()
        .from(approvals)
        .where(and(eq(approvals.id, approvalId), eq(approvals.orgId, orgId)))
        .limit(1);
      if (!existing) throw new AppException({ code: 'NOT_FOUND', message: 'Approval not found', status: HttpStatus.NOT_FOUND, recoverable: false });
      if (existing.requestedBy !== userId) throw new AppException({ code: 'FORBIDDEN', message: 'Only the requester can withdraw', status: HttpStatus.FORBIDDEN, recoverable: false });
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Approval is not pending', status: HttpStatus.BAD_REQUEST });
    }

    const ruleName = (cancelled.ruleSnapshot as any)?.name ?? null;

    await this.auditWriter.write({
      orgId, actorId: userId, action: 'approval.cancelled', resourceType: 'approval',
      resourceId: approvalId, resourceName: ruleName,
      metadata: { actionType: cancelled.actionType, ruleId: cancelled.ruleId },
    });

    this.notificationsService.notify({
      orgId,
      category: 'approvals',
      title: `Withdrawn: ${ruleName ?? 'Approval request'}`,
      body: 'The requester withdrew this approval request.',
      actionUrl: `${appConfig.frontendUrl}/approvals?tab=history`,
      resourceType: 'approval',
      resourceId: approvalId,
      severity: 'info',
      recipients: await this.recipientResolver.resolve(orgId, 'approvals'),
    }).catch((error) => log.error({ error: String(error), approvalId }, 'Failed to send cancel notification'));

    return cancelled;
  }

  @Cron('*/5 * * * *')
  async recoverStaleRetries() {
    const db = getDb();
    const staleThreshold = new Date(Date.now() - ApprovalsService.RETRY_STALE_MINUTES * 60 * 1000);

    const recovered = await db
      .update(approvals)
      .set({
        status: 'approved_execution_failed',
        retryCount: sql`${approvals.retryCount} + 1`,
        lastError: sql`COALESCE(${approvals.lastError}, 'The retry timed out. You can try again.')`,
      })
      .where(
        and(
          eq(approvals.status, 'retrying'),
          lt(approvals.lastRetryAt, staleThreshold),
        ),
      )
      .returning();

    if (recovered.length > 0) {
      log.error({ count: recovered.length, ids: recovered.map((r) => r.id) }, 'Recovered stale retrying approvals');
    }

    return recovered.length;
  }

  async forceExecute(approvalId: string, orgId: string, actorId: string): Promise<typeof approvals.$inferSelect> {
    const db = getDb();

    const [membership] = await db
      .select({ role: orgMembers.role })
      .from(orgMembers)
      .where(and(eq(orgMembers.userId, actorId), eq(orgMembers.orgId, orgId)))
      .limit(1);

    if (membership?.role !== 'owner') {
      throw new AppException({
        code: 'FORBIDDEN',
        message: 'Only organization owners can force-execute approvals',
        status: HttpStatus.FORBIDDEN,
      });
    }

    const [claimed] = await db
      .update(approvals)
      .set({ status: 'retrying', lastRetryAt: new Date() })
      .where(
        and(
          eq(approvals.id, approvalId),
          eq(approvals.orgId, orgId),
          eq(approvals.status, 'approved_execution_failed'),
          sql`${approvals.retryCount} >= ${ApprovalsService.MAX_RETRIES}`,
        ),
      )
      .returning();

    if (!claimed) {
      throw new AppException({
        code: 'CONFLICT',
        message: 'Approval is not at max retries or is already being retried',
        status: HttpStatus.CONFLICT,
      });
    }

    const ruleName = (claimed.ruleSnapshot as any)?.name ?? 'Unknown rule';

    try {
      await this.executeApprovedAction(claimed);

      const [updated] = await db
        .update(approvals)
        .set({
          status: 'approved',
          executedAt: new Date(),
          retryCount: claimed.retryCount + 1,
          lastError: null,
        })
        .where(and(eq(approvals.id, approvalId), eq(approvals.status, 'retrying')))
        .returning();

      await this.auditWriter.write({
        orgId, actorId, action: 'approval.force_executed', resourceType: 'approval',
        resourceId: approvalId, resourceName: ruleName,
        metadata: { actionType: claimed.actionType, ruleId: claimed.ruleId, attempt: claimed.retryCount + 1, forced: true },
      });

      return updated ?? claimed;
    } catch (error) {
      const rawError = error instanceof Error ? error.message : String(error);

      await db
        .update(approvals)
        .set({
          status: 'approved_execution_failed',
          retryCount: claimed.retryCount + 1,
          lastError: rawError,
        })
        .where(and(eq(approvals.id, approvalId), eq(approvals.status, 'retrying')));

      await this.auditWriter.write({
        orgId, actorId, action: 'approval.force_execute_failed', resourceType: 'approval',
        resourceId: approvalId, resourceName: ruleName,
        metadata: { actionType: claimed.actionType, ruleId: claimed.ruleId, attempt: claimed.retryCount + 1, forced: true, rawError },
      });

      const userFriendlyError = classifyRetryError(rawError);
      throw new AppException({
        code: 'SERVICE_UNAVAILABLE',
        message: userFriendlyError,
        status: HttpStatus.BAD_GATEWAY,
      });
    }
  }

  async getFailedForRule(ruleId: string, orgId: string) {
    const db = getDb();
    const [failed] = await db
      .select()
      .from(approvals)
      .where(
        and(
          eq(approvals.ruleId, ruleId),
          eq(approvals.orgId, orgId),
          sql`${approvals.status} IN ('approved_execution_failed', 'retrying')`,
        ),
      )
      .orderBy(desc(approvals.createdAt))
      .limit(1);
    return failed ?? null;
  }

  private async resolveUserName(userId: string): Promise<string> {
    const db = getDb();
    const [user] = await db
      .select({ name: users.name, email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return user?.name || user?.email || 'A team member';
  }

  private async resolveUserNames(userIds: string[]): Promise<Map<string, string>> {
    if (userIds.length === 0) return new Map();
    const db = getDb();
    const resolved = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(inArray(users.id, [...new Set(userIds)]));
    return new Map(resolved.map((u) => [u.id, u.name || u.email || 'A team member']));
  }

  // All action handlers MUST be idempotent. The retry mechanism and stale recovery cron
  // mean an action could execute more than once in edge cases (e.g., action succeeds but
  // DB write fails, cron resets row, user retries again). Current action (setMode) is
  // idempotent. Future action types must maintain this guarantee.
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
