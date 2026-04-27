import { Injectable } from '@nestjs/common';
import { toZonedTime } from 'date-fns-tz';
import { getDb, businessHours, organizations } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import type { BusinessHoursSchedule } from '@tinyops/shared';

interface CacheEntry {
  data: { schedule: BusinessHoursSchedule | null; timezone: string };
  expiresAt: number;
}

@Injectable()
export class BusinessHoursService {
  private cache = new Map<string, CacheEntry>();
  private readonly TTL_MS = 60_000;

  async getByOrgId(orgId: string) {
    const db = getDb();
    const [row] = await db
      .select()
      .from(businessHours)
      .where(eq(businessHours.orgId, orgId))
      .limit(1);
    return row ?? null;
  }

  async upsert(orgId: string, schedule: BusinessHoursSchedule) {
    const db = getDb();
    const existing = await this.getByOrgId(orgId);

    if (existing) {
      const [updated] = await db
        .update(businessHours)
        .set({ schedule, updatedAt: new Date() })
        .where(eq(businessHours.orgId, orgId))
        .returning();
      this.cache.delete(orgId);
      return updated;
    }

    const [created] = await db
      .insert(businessHours)
      .values({ orgId, schedule })
      .returning();
    this.cache.delete(orgId);
    return created;
  }

  async isCurrentlyBusinessHours(orgId: string, now = new Date()): Promise<boolean> {
    const cached = this.getCached(orgId);
    if (cached !== undefined) {
      if (!cached.schedule) return true;
      return this.evaluateSchedule(cached.schedule, cached.timezone, now);
    }

    const db = getDb();
    const [bh] = await db
      .select()
      .from(businessHours)
      .where(eq(businessHours.orgId, orgId))
      .limit(1);

    const [org] = await db
      .select({ timezone: organizations.timezone })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    const timezone = org?.timezone ?? 'UTC';

    if (!bh || !bh.isEnabled) {
      this.setCache(orgId, { schedule: null, timezone });
      return true;
    }

    const schedule = bh.schedule as BusinessHoursSchedule;
    this.setCache(orgId, { schedule, timezone });
    return this.evaluateSchedule(schedule, timezone, now);
  }

  async getOrgTimezone(orgId: string): Promise<string> {
    const db = getDb();
    const [org] = await db
      .select({ timezone: organizations.timezone })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    return org?.timezone ?? 'UTC';
  }

  async setOrgTimezone(orgId: string, timezone: string) {
    const db = getDb();
    const [updated] = await db
      .update(organizations)
      .set({ timezone, updatedAt: new Date() })
      .where(eq(organizations.id, orgId))
      .returning();
    this.cache.delete(orgId);
    return updated;
  }

  async getScheduleAndTimezone(
    orgId: string,
  ): Promise<{ schedule: BusinessHoursSchedule | null; timezone: string }> {
    const cached = this.getCached(orgId);
    if (cached !== undefined) {
      return { schedule: cached.schedule, timezone: cached.timezone };
    }

    const db = getDb();
    const [bh] = await db
      .select()
      .from(businessHours)
      .where(eq(businessHours.orgId, orgId))
      .limit(1);

    const [org] = await db
      .select({ timezone: organizations.timezone })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    const timezone = org?.timezone ?? 'UTC';

    if (!bh || !bh.isEnabled) {
      this.setCache(orgId, { schedule: null, timezone });
      return { schedule: null, timezone };
    }

    const schedule = bh.schedule as BusinessHoursSchedule;
    this.setCache(orgId, { schedule, timezone });
    return { schedule, timezone };
  }

  private evaluateSchedule(
    schedule: BusinessHoursSchedule,
    timezone: string,
    now: Date,
  ): boolean {
    const nowInTz = toZonedTime(now, timezone);
    const dayNames = [
      'sunday',
      'monday',
      'tuesday',
      'wednesday',
      'thursday',
      'friday',
      'saturday',
    ];
    const dayName = dayNames[nowInTz.getDay()];
    const daySchedule = schedule[dayName];

    if (!daySchedule || !daySchedule.enabled) return false;

    const h = String(nowInTz.getHours()).padStart(2, '0');
    const m = String(nowInTz.getMinutes()).padStart(2, '0');
    const timeStr = `${h}:${m}`;

    return timeStr >= daySchedule.start && timeStr < daySchedule.end;
  }

  private getCached(
    orgId: string,
  ): { schedule: BusinessHoursSchedule | null; timezone: string } | undefined {
    const entry = this.cache.get(orgId);
    if (!entry || Date.now() > entry.expiresAt) return undefined;
    return entry.data;
  }

  private setCache(
    orgId: string,
    data: { schedule: BusinessHoursSchedule | null; timezone: string },
  ) {
    this.cache.set(orgId, { data, expiresAt: Date.now() + this.TTL_MS });
  }
}
