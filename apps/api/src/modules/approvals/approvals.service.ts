import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import {
  getDb,
  approvals,
  approvalResponses,
  rules,
  auditEvents,
  orgMembers,
} from '@tinyops/db';
import { eq, and, desc, sql, lt } from 'drizzle-orm';
import { RulesService } from '../rules/rules.service';

const APPROVAL_EXPIRY_HOURS = 72;

@Injectable()
export class ApprovalsService {
  constructor(private readonly rulesService: RulesService) {}

  async requestApproval(input: {
    orgId: string;
    ruleId: string;
    requestedBy: string;
    actionType: string;
    notes?: string;
  }) {
    const db = getDb();

    const rule = await this.rulesService.findByIdAndOrg(input.ruleId, input.orgId);
    if (!rule) throw new NotFoundException('Rule not found');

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

    await this.writeAuditEvent(input.orgId, input.requestedBy, 'approval.requested', 'approval', approval.id, rule.name, {
      actionType: input.actionType,
      ruleId: input.ruleId,
      ruleName: rule.name,
    });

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

    if (!existing) throw new NotFoundException('Approval not found');
    if (existing.expiresAt < new Date()) throw new BadRequestException('Approval has expired');
    if (existing.requestedBy === responderId) throw new ForbiddenException('Cannot approve your own request');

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

    if (!locked) throw new BadRequestException('Approval is not pending');

    await db.insert(approvalResponses).values({
      approvalId,
      responderId,
      decision: 'approved',
      comment,
    });

    let executedAt: Date | null = null;
    let finalStatus = 'approved';

    try {
      if (existing.executedAt) {
        executedAt = existing.executedAt;
      } else {
        await this.executeApprovedAction(existing);
        executedAt = new Date();
      }
    } catch {
      finalStatus = 'approved_execution_failed';
    }

    const [updated] = await db
      .update(approvals)
      .set({
        status: finalStatus,
        resolvedAt: new Date(),
        resolvedBy: responderId,
        executedAt,
      })
      .where(eq(approvals.id, approvalId))
      .returning();

    await this.writeAuditEvent(existing.orgId, responderId, 'approval.approved', 'approval', approvalId, null, {
      actionType: existing.actionType,
      ruleId: existing.ruleId,
      executionStatus: finalStatus,
    });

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
      if (!existing) throw new NotFoundException('Approval not found');
      throw new BadRequestException('Approval is not pending');
    }

    await db.insert(approvalResponses).values({
      approvalId,
      responderId,
      decision: 'denied',
      comment,
    });

    const updated = locked;

    await this.writeAuditEvent(locked.orgId, responderId, 'approval.denied', 'approval', approvalId, null, {
      actionType: locked.actionType,
      ruleId: locked.ruleId,
      reason: comment,
    });

    return updated;
  }

  async retryExecution(approvalId: string, orgId: string, actorId: string) {
    const db = getDb();
    const [existing] = await db
      .select()
      .from(approvals)
      .where(and(eq(approvals.id, approvalId), eq(approvals.orgId, orgId)))
      .limit(1);

    if (!existing) throw new NotFoundException('Approval not found');
    if (existing.status !== 'approved_execution_failed')
      throw new BadRequestException('Only failed executions can be retried');

    try {
      await this.executeApprovedAction(existing);
      const [updated] = await db
        .update(approvals)
        .set({ status: 'approved', executedAt: new Date() })
        .where(eq(approvals.id, approvalId))
        .returning();
      return updated;
    } catch (error) {
      throw new BadRequestException(`Retry failed: ${(error as Error).message}`);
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
    if (!approval) throw new NotFoundException('Approval not found');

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

  private async writeAuditEvent(
    orgId: string,
    actorId: string,
    action: string,
    resourceType: string,
    resourceId: string | null,
    resourceName: string | null,
    metadata: Record<string, unknown> | null,
  ) {
    try {
      const db = getDb();
      await db.insert(auditEvents).values({
        orgId,
        actorId,
        action,
        resourceType,
        resourceId,
        resourceName,
        metadata,
      });
    } catch (error) {
      console.warn('Audit write failed:', (error as Error).message);
    }
  }
}
