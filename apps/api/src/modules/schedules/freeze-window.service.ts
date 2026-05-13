import { Injectable, HttpStatus } from '@nestjs/common';
import { getDb, freezeWindows, organizations, users } from '@tinyops/db';
import { isInRecurringFreezeWindow } from '@tinyops/shared';
import { eq, and, sql, desc, getTableColumns } from 'drizzle-orm';
import type { FreezeWindowStatus, RecurrenceRule } from '@tinyops/shared';
import { AppException } from '../../common/app-exception';
import { AuditWriterService } from '../../common/services/audit-writer.service';
import { logger as rootLogger } from '../../common/logger';

const logger = rootLogger.child({ service: 'FreezeWindowService' });

interface CreateFreezeWindowDto {
  name: string;
  description?: string;
  startsAt: string;
  endsAt: string;
  isRecurring?: boolean;
  recurrenceRule?: RecurrenceRule;
}

interface UpdateFreezeWindowDto {
  name?: string;
  description?: string;
  startsAt?: string;
  endsAt?: string;
  isRecurring?: boolean;
  recurrenceRule?: RecurrenceRule;
}

@Injectable()
export class FreezeWindowService {
  private readonly MAX_WINDOWS_PER_ORG = 50;

  constructor(private readonly auditWriter: AuditWriterService) {}

  async create(orgId: string, data: CreateFreezeWindowDto, userId?: string) {
    const db = getDb();
    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(freezeWindows).where(eq(freezeWindows.orgId, orgId));
    if (count >= this.MAX_WINDOWS_PER_ORG) {
      throw new AppException({ code: 'CONFLICT', message: `Maximum of ${this.MAX_WINDOWS_PER_ORG} freeze windows per organization. Delete expired windows to create new ones.`, status: HttpStatus.CONFLICT });
    }
    const [window] = await db
      .insert(freezeWindows)
      .values({
        orgId,
        name: data.name,
        description: data.description,
        startsAt: new Date(data.startsAt),
        endsAt: new Date(data.endsAt),
        isRecurring: data.isRecurring ?? false,
        recurrenceRule: data.recurrenceRule ?? null,
        createdBy: userId ?? null,
      })
      .returning();
    return this.withComputedStatus(window);
  }

  async findByOrg(orgId: string) {
    const db = getDb();
    const windows = await db
      .select({
        ...getTableColumns(freezeWindows),
        createdByName: users.name,
        endedEarlyByName: sql<string | null>`(SELECT name FROM users WHERE id = ${freezeWindows.endedEarlyBy})`,
      })
      .from(freezeWindows)
      .leftJoin(users, eq(freezeWindows.createdBy, users.id))
      .where(eq(freezeWindows.orgId, orgId))
      .orderBy(desc(freezeWindows.createdAt))
      .limit(this.MAX_WINDOWS_PER_ORG);
    return windows.map((w) => this.withComputedStatus(w));
  }

  async findById(id: string) {
    const db = getDb();
    const [window] = await db
      .select()
      .from(freezeWindows)
      .where(eq(freezeWindows.id, id))
      .limit(1);
    return window ? this.withComputedStatus(window) : null;
  }

  async update(id: string, orgId: string, data: UpdateFreezeWindowDto) {
    const existing = await this.findByIdAndOrg(id, orgId);
    if (!existing) throw new AppException({ code: 'NOT_FOUND', message: 'Freeze window not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const db = getDb();
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (data.name !== undefined) updates.name = data.name;
    if (data.description !== undefined) updates.description = data.description;
    if (data.startsAt !== undefined) updates.startsAt = new Date(data.startsAt);
    if (data.endsAt !== undefined) updates.endsAt = new Date(data.endsAt);
    if (data.isRecurring !== undefined) updates.isRecurring = data.isRecurring;
    if (data.recurrenceRule !== undefined) updates.recurrenceRule = data.recurrenceRule;

    const [updated] = await db
      .update(freezeWindows)
      .set(updates)
      .where(and(eq(freezeWindows.id, id), eq(freezeWindows.orgId, orgId)))
      .returning();
    return this.withComputedStatus(updated);
  }

  async delete(id: string, orgId: string) {
    const existing = await this.findByIdAndOrg(id, orgId);
    if (!existing) throw new AppException({ code: 'NOT_FOUND', message: 'Freeze window not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const db = getDb();
    await db
      .delete(freezeWindows)
      .where(and(eq(freezeWindows.id, id), eq(freezeWindows.orgId, orgId)));
  }

  async endEarly(id: string, orgId: string, userId: string, reason?: string) {
    const existing = await this.findByIdAndOrg(id, orgId);
    if (!existing) throw new AppException({ code: 'NOT_FOUND', message: 'Freeze window not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    if (!existing.isActive) {
      return this.withComputedStatus(existing);
    }

    const now = new Date();
    const db = getDb();
    const [updated] = await db
      .update(freezeWindows)
      .set({
        endsAt: now,
        isActive: false,
        endedEarlyBy: userId,
        endedEarlyAt: now,
        endedEarlyReason: reason || null,
        updatedAt: now,
      })
      .where(and(
        eq(freezeWindows.id, id),
        eq(freezeWindows.orgId, orgId),
        eq(freezeWindows.isActive, true),
      ))
      .returning();

    if (!updated) {
      const current = await this.findByIdAndOrg(id, orgId);
      if (!current) throw new AppException({ code: 'NOT_FOUND', message: 'Freeze window not found', status: HttpStatus.NOT_FOUND, recoverable: false });
      return this.withComputedStatus(current);
    }

    void this.auditWriter.write({
      orgId,
      actorId: userId,
      action: 'freeze.ended_early',
      resourceType: 'freeze',
      resourceId: id,
      resourceName: existing.name,
      metadata: reason ? { reason } : null,
    }).catch((err) => logger.error({ err, orgId, freezeId: id }, 'Failed to write freeze audit event'));

    return this.withComputedStatus(updated);
  }

  async quickFreeze(orgId: string, durationMinutes: number, reason?: string, userId?: string) {
    if (durationMinutes <= 0) throw new AppException({ code: 'VALIDATION_FAILED', message: 'Duration must be positive', status: HttpStatus.BAD_REQUEST });

    const now = new Date();
    const endsAt = new Date(now.getTime() + durationMinutes * 60_000);

    return this.create(orgId, {
      name: reason || `Quick freeze (${this.formatDuration(durationMinutes)})`,
      description: reason ? undefined : 'Created via Quick Freeze',
      startsAt: now.toISOString(),
      endsAt: endsAt.toISOString(),
    }, userId);
  }

  async isCurrentlyFrozen(orgId: string): Promise<{ frozen: boolean; activeWindow?: { id: string; name: string; endsAt: Date } }> {
    const db = getDb();
    const now = new Date();

    const [org] = await db
      .select({ timezone: organizations.timezone })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const timezone = org?.timezone ?? 'UTC';

    // eslint-disable-next-line tinyops/no-unbounded-query -- Intentional: bounded by MAX_WINDOWS_PER_ORG creation limit. The previous .limit(100) was bug #428.
    const activeWindows = await db
      .select({
        id: freezeWindows.id,
        name: freezeWindows.name,
        startsAt: freezeWindows.startsAt,
        endsAt: freezeWindows.endsAt,
        isRecurring: freezeWindows.isRecurring,
        recurrenceRule: freezeWindows.recurrenceRule,
      })
      .from(freezeWindows)
      .where(and(eq(freezeWindows.orgId, orgId), eq(freezeWindows.isActive, true)));

    for (const w of activeWindows) {
      if (w.isRecurring && w.recurrenceRule) {
        const rule = w.recurrenceRule as RecurrenceRule;
        if (isInRecurringFreezeWindow(rule, timezone, now)) {
          logger.info({ orgId, windowId: w.id, windowName: w.name }, 'Rule execution blocked by freeze window');
          return { frozen: true, activeWindow: { id: w.id, name: w.name, endsAt: w.endsAt } };
        }
      } else {
        if (now >= w.startsAt && now < w.endsAt) {
          logger.info({ orgId, windowId: w.id, windowName: w.name }, 'Rule execution blocked by freeze window');
          return { frozen: true, activeWindow: { id: w.id, name: w.name, endsAt: w.endsAt } };
        }
      }
    }

    return { frozen: false };
  }

  async getFreezeStatus(orgId: string) {
    const db = getDb();
    const { frozen, activeWindow } = await this.isCurrentlyFrozen(orgId);

    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(freezeWindows)
      .where(and(eq(freezeWindows.orgId, orgId), eq(freezeWindows.isActive, true)))
      .limit(1);

    return {
      frozen,
      activeWindow: activeWindow ?? null,
      totalActiveWindows: count,
      maxWindows: this.MAX_WINDOWS_PER_ORG,
    };
  }

  private async findByIdAndOrg(id: string, orgId: string) {
    const db = getDb();
    const [window] = await db
      .select()
      .from(freezeWindows)
      .where(and(eq(freezeWindows.id, id), eq(freezeWindows.orgId, orgId)))
      .limit(1);
    return window ?? null;
  }

  private withComputedStatus<T extends { isActive: boolean; startsAt: Date; endsAt: Date; endedEarlyBy?: string | null }>(
    window: T,
  ): T & { computedStatus: FreezeWindowStatus } {
    const now = new Date();
    let computedStatus: FreezeWindowStatus;

    if (window.isActive && new Date(window.startsAt) <= now && new Date(window.endsAt) > now) {
      computedStatus = 'active';
    } else if (window.isActive && new Date(window.startsAt) > now) {
      computedStatus = 'scheduled';
    } else if (!window.isActive && window.endedEarlyBy) {
      computedStatus = 'ended_early';
    } else {
      computedStatus = 'expired';
    }

    return { ...window, computedStatus };
  }

  private formatDuration(minutes: number): string {
    if (minutes < 60) return `${minutes}m`;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
  }
}
