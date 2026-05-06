import { Injectable } from '@nestjs/common';
import { getDb, auditEvents, failedAuditEvents } from '@tinyops/db';
import { logger } from '../logger';

const auditLogger = logger.child({ module: 'audit' });

interface AuditEventPayload {
  orgId: string;
  actorId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  resourceName: string | null;
  metadata: Record<string, unknown> | null;
}

@Injectable()
export class AuditWriterService {
  async write(payload: AuditEventPayload): Promise<void> {
    const maxRetries = 2;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const db = getDb();
        await db.insert(auditEvents).values(payload);
        return;
      } catch (error) {
        const isLastAttempt = attempt === maxRetries;
        if (isLastAttempt) {
          auditLogger.error(
            {
              err: error,
              orgId: payload.orgId,
              actorId: payload.actorId,
              action: payload.action,
              resourceType: payload.resourceType,
              resourceId: payload.resourceId,
              attempt: attempt + 1,
            },
            'Audit write failed after %d attempts',
            maxRetries + 1,
          );
          await this.writeToDeadLetter(payload, error as Error);
          return;
        }
        auditLogger.warn(
          { err: error, action: payload.action, attempt: attempt + 1 },
          'Audit write failed, retrying',
        );
        await this.delay(Math.pow(2, attempt) * 1000);
      }
    }
  }

  private async writeToDeadLetter(
    payload: AuditEventPayload,
    error: Error,
  ): Promise<void> {
    try {
      const db = getDb();
      await db.insert(failedAuditEvents).values({
        orgId: payload.orgId,
        payload,
        errorMessage: error.message,
        errorStack: error.stack ?? null,
      });
      auditLogger.error(
        { orgId: payload.orgId, action: payload.action },
        'Audit event written to dead letter table',
      );
    } catch (dlqError) {
      auditLogger.fatal(
        { err: dlqError, originalAction: payload.action, orgId: payload.orgId },
        'Dead letter write also failed — audit event permanently lost',
      );
    }
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
