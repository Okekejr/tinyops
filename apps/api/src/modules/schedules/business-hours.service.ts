import { Injectable, OnModuleInit } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { toZonedTime } from 'date-fns-tz';
import { getDb, businessHours, organizations } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import type { BusinessHoursSchedule } from '@tinyops/shared';
import { logger as rootLogger } from '../../common/logger';
import { BoundedMap } from '../../common/bounded-map';
import { CACHE_NAMES } from '../../common/cache-names';

const logger = rootLogger.child({ service: 'BusinessHoursService' });

interface CacheData {
  schedule: BusinessHoursSchedule | null;
  timezone: string;
}

@Injectable()
export class BusinessHoursService implements OnModuleInit {
  private cache = new BoundedMap<string, CacheData>({
    maxSize: 500,
    ttlMs: 60_000,
    mode: 'count',
    name: CACHE_NAMES.BUSINESS_HOURS,
  });

  constructor(private readonly eventEmitter: EventEmitter2) {}

  async onModuleInit(): Promise<void> {
    try {
      const db = getDb();
      const allSchedules = await db
        .select({
          orgId: businessHours.orgId,
          schedule: businessHours.schedule,
          timezone: organizations.timezone,
        })
        .from(businessHours)
        .innerJoin(organizations, eq(organizations.id, businessHours.orgId))
        .where(eq(businessHours.isEnabled, true))
        .limit(500);
      for (const s of allSchedules) {
        this.cache.set(s.orgId, {
          schedule: s.schedule as BusinessHoursSchedule,
          timezone: s.timezone ?? 'UTC',
        });
      }
      logger.info({ count: allSchedules.length }, 'Business hours cache warmed');
    } catch (err) {
      logger.warn({ err }, 'Cache warming failed for business-hours, starting cold');
    }
  }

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

    const [result] = await db
      .insert(businessHours)
      .values({ orgId, schedule, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: businessHours.orgId,
        set: { schedule, updatedAt: new Date() },
      })
      .returning();

    this.cache.delete(orgId);
    logger.info({ orgId }, 'Business hours upserted');
    return result;
  }

  async isCurrentlyBusinessHours(orgId: string, now = new Date()): Promise<boolean> {
    const cached = this.cache.get(orgId);
    if (cached) {
      if (!cached.schedule) return true;
      return this.evaluateSchedule(cached.schedule, cached.timezone, now);
    }

    try {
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
        this.cache.set(orgId, { schedule: null, timezone });
        return true;
      }

      const schedule = bh.schedule as BusinessHoursSchedule;
      this.cache.set(orgId, { schedule, timezone });
      return this.evaluateSchedule(schedule, timezone, now);
    } catch (err) {
      logger.warn({ err, orgId }, 'Business hours lookup failed, failing closed (rule will not execute)');
      this.eventEmitter.emit('system.degraded', {
        orgId,
        type: 'business-hours',
        message: 'Business hours verification failed. Rule execution was blocked as a safety measure.',
      });
      return false;
    }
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
    const cached = this.cache.get(orgId);
    if (cached) {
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
      this.cache.set(orgId, { schedule: null, timezone });
      return { schedule: null, timezone };
    }

    const schedule = bh.schedule as BusinessHoursSchedule;
    this.cache.set(orgId, { schedule, timezone });
    return { schedule, timezone };
  }

  async simulateAt(orgId: string, dayOfWeek: number, time: string): Promise<boolean> {
    const { schedule } = await this.getScheduleAndTimezone(orgId);
    if (!schedule) return true;

    const [h, m] = time.split(':').map(Number);
    if (Number.isNaN(h) || Number.isNaN(m)) return true;
    const now = new Date();
    const diff = dayOfWeek - now.getUTCDay();
    const target = new Date(now);
    target.setUTCDate(target.getUTCDate() + diff);
    target.setUTCHours(h, m, 0, 0);

    // Pass 'UTC' so toZonedTime is a no-op — the Date fields already represent the desired day/time
    return this.evaluateSchedule(schedule, 'UTC', target);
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
    const dayIndex = nowInTz.getDay();
    const dayName = dayNames[dayIndex];
    const daySchedule = schedule[dayName];

    const h = String(nowInTz.getHours()).padStart(2, '0');
    const m = String(nowInTz.getMinutes()).padStart(2, '0');
    const timeStr = `${h}:${m}`;

    if (daySchedule?.enabled) {
      if (daySchedule.start <= daySchedule.end) {
        if (timeStr >= daySchedule.start && timeStr < daySchedule.end) return true;
      } else {
        if (timeStr >= daySchedule.start || timeStr < daySchedule.end) return true;
      }
    }

    const prevDayIndex = (dayIndex + 6) % 7;
    const prevDayName = dayNames[prevDayIndex];
    const prevDaySchedule = schedule[prevDayName];

    if (prevDaySchedule?.enabled && prevDaySchedule.start > prevDaySchedule.end) {
      if (timeStr < prevDaySchedule.end) return true;
    }

    return false;
  }

}
