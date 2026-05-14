import { Injectable } from '@nestjs/common';
import { FailedOperationsService } from './failed-operations.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { AuditWriterService } from '../../common/services/audit-writer.service';
import { logger } from '../../common/logger';
import { getDb, failedOperations } from '@tinyops/db';
import { eq, and, sql } from 'drizzle-orm';
import { FAILED_OPERATION_STATUS } from '@tinyops/shared';

const MAX_RETRIES = 3;

@Injectable()
export class OperationsRetryService {
  constructor(
    private readonly failedOps: FailedOperationsService,
    private readonly integrationsService: IntegrationsService,
    private readonly auditWriter: AuditWriterService,
  ) {}

  async retry(id: string, orgId: string, userId?: string) {
    const db = getDb();

    const [claimed] = await db
      .update(failedOperations)
      .set({
        retryCount: sql`${failedOperations.retryCount} + 1`,
        lastRetryAt: new Date(),
      })
      .where(and(
        eq(failedOperations.id, id),
        eq(failedOperations.orgId, orgId),
        eq(failedOperations.status, FAILED_OPERATION_STATUS.OPEN),
        eq(failedOperations.retryable, 'yes'),
        sql`${failedOperations.retryCount} < ${MAX_RETRIES}`,
      ))
      .returning();

    if (!claimed) {
      const [op] = await db
        .select({ retryCount: failedOperations.retryCount, status: failedOperations.status, retryable: failedOperations.retryable })
        .from(failedOperations)
        .where(and(eq(failedOperations.id, id), eq(failedOperations.orgId, orgId)))
        .limit(1);
      if (op && op.retryCount >= MAX_RETRIES) {
        try { await this.failedOps.markExpired(id, orgId); } catch (markErr) { logger.error({ err: markErr, id, orgId }, 'Failed to mark operation as expired'); }
        return { success: false, reason: 'max_retries_exceeded' };
      }
      if (!op) {
        return { success: false, reason: 'not_found' };
      }
      return { success: false, reason: 'not_retryable' };
    }

    const op = claimed;

    try {
      await this.executeRetry(op);
      await this.failedOps.resolve(id, orgId, 'retry');
      await this.auditWriter.write({
        orgId,
        actorId: userId ?? null,
        action: 'operations_health.retry_succeeded',
        resourceType: 'failed_operation',
        resourceId: id,
        resourceName: op.title,
        metadata: { category: op.category, operation: op.operation },
      });
      return { success: true };
    } catch (err) {
      logger.error({ err, operationId: id, orgId }, 'Retry failed');
      await this.auditWriter.write({
        orgId,
        actorId: userId ?? null,
        action: 'operations_health.retry_failed',
        resourceType: 'failed_operation',
        resourceId: id,
        resourceName: op.title,
        metadata: { category: op.category, operation: op.operation, error: String(err) },
      });
      return { success: false, reason: 'retry_failed' };
    }
  }

  private async executeRetry(op: typeof failedOperations.$inferSelect) {
    const ctx = (op.context ?? {}) as Record<string, unknown>;
    const orgId = op.orgId;

    switch (op.operation) {
      case 'set_commit_status': {
        const sha = ctx.sha as string | undefined;
        const repo = ctx.repo as string | undefined;
        if (!sha || !repo) throw new Error('Missing sha or repo in context for commit status retry');
        await this.integrationsService.executeAction(orgId, 'github', 'set_commit_status', {
          sha,
          state: (ctx.state as string) ?? 'success',
          context: (ctx.context as string) ?? 'TinyOps/override',
          description: (ctx.description as string) ?? 'Override approved',
        }, { repo });
        break;
      }

      case 'pr_comment': {
        const body = ctx.body as string | undefined;
        const repo = ctx.repo as string | undefined;
        const prNumber = ctx.prNumber as number | undefined;
        if (!body || !repo || !prNumber) throw new Error('Missing body, repo, or prNumber in context for PR comment retry');
        await this.integrationsService.executeAction(orgId, 'github', 'pr_comment', {
          body,
          number: prNumber,
        }, { repo });
        break;
      }

      case 'send_alert_email': {
        const recipientEmail = ctx.recipientEmail as string | undefined;
        const subject = ctx.subject as string | undefined;
        const emailData = ctx.emailData as Record<string, unknown> | undefined;
        if (!recipientEmail || !subject) throw new Error('Missing recipientEmail or subject in context for email retry');
        const { sendTemplateEmail } = await import('@tinyops/email');
        await sendTemplateEmail({
          to: recipientEmail,
          subject,
          templateId: 'system-alert',
          data: emailData ?? {},
        });
        break;
      }

      case 'limit_reached':
      case 'auto_recovery':
        return;

      default:
        throw new Error(`Unsupported operation for retry: ${op.operation}`);
    }
  }
}
