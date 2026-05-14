import { toZonedTime } from 'date-fns-tz';
import type {
  ScheduleGuard,
  ScheduleGuardResult,
  BusinessHoursSchedule,
} from '../types/rule';

const DAY_NAMES = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

export function evaluateScheduleGuard(
  guard: ScheduleGuard,
  businessHours: BusinessHoursSchedule | null,
  orgTimezone: string,
  now: Date,
  activeFreezeWindow?: { name: string; endsAt: Date } | null,
): ScheduleGuardResult {
  const nowInTz = toTimezone(now, orgTimezone);
  const timeStr = formatTime(nowInTz);
  const dayIndex = nowInTz.getDay();
  const dayName = DAY_NAMES[dayIndex];

  if (guard.excludeFreezeWindows && activeFreezeWindow) {
    const endsAtInTz = toTimezone(activeFreezeWindow.endsAt, orgTimezone);
    return {
      allowed: false,
      reason: `Freeze window active: "${activeFreezeWindow.name}" (ends ${formatDateTime(endsAtInTz, orgTimezone)})`,
    };
  }

  if (guard.duringBusinessHours) {
    if (businessHours) {
      const daySchedule = businessHours[dayName];
      const prevDayIndex = (dayIndex + 6) % 7;
      const prevDayName = DAY_NAMES[prevDayIndex];
      const prevDaySchedule = businessHours[prevDayName];

      let isWithinHours = false;

      if (daySchedule?.enabled) {
        if (daySchedule.start <= daySchedule.end) {
          isWithinHours = timeStr >= daySchedule.start && timeStr < daySchedule.end;
        } else {
          isWithinHours = timeStr >= daySchedule.start || timeStr < daySchedule.end;
        }
      }

      if (!isWithinHours && prevDaySchedule?.enabled && prevDaySchedule.start > prevDaySchedule.end) {
        isWithinHours = timeStr < prevDaySchedule.end;
      }

      if (!isWithinHours) {
        if (!daySchedule || !daySchedule.enabled) {
          return {
            allowed: false,
            reason: `Outside business hours: ${capitalize(dayName)} is not a business day (evaluated at ${formatDateTime(nowInTz, orgTimezone)})`,
          };
        }
        const range = formatBusinessHoursRange(businessHours);
        return {
          allowed: false,
          reason: `Outside business hours (evaluated at ${formatDateTime(nowInTz, orgTimezone)}, business hours are ${range})`,
        };
      }
    }
  }

  if (guard.daysOfWeek && guard.daysOfWeek.length > 0) {
    if (!guard.daysOfWeek.includes(dayIndex)) {
      const allowedDays = guard.daysOfWeek.map((d) => DAY_NAMES[d]).join(', ');
      return {
        allowed: false,
        reason: `Not a scheduled day: ${capitalize(dayName)} is not in [${allowedDays}] (evaluated at ${formatDateTime(nowInTz, orgTimezone)})`,
      };
    }
  }

  return { allowed: true };
}

function toTimezone(date: Date, timezone: string): Date {
  return toZonedTime(date, timezone);
}

function formatTime(date: Date): string {
  const h = String(date.getHours()).padStart(2, '0');
  const m = String(date.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

function formatDateTime(date: Date, timezone: string): string {
  const time = formatTime(date);
  const abbr = getTimezoneAbbr(date, timezone);
  return `${time} ${abbr}`;
}

function getTimezoneAbbr(date: Date, timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      timeZoneName: 'short',
    }).formatToParts(date);
    const tzPart = parts.find((p) => p.type === 'timeZoneName');
    return tzPart?.value ?? timezone;
  } catch {
    return timezone;
  }
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function formatBusinessHoursRange(schedule: BusinessHoursSchedule): string {
  const enabledDays = DAY_NAMES.filter(
    (d) => schedule[d]?.enabled,
  );
  if (enabledDays.length === 0) return 'no business hours configured';

  const firstDay = enabledDays[0];
  const start = schedule[firstDay]?.start ?? '09:00';
  const end = schedule[firstDay]?.end ?? '17:00';
  const isOvernight = start > end;

  const dayRange =
    enabledDays.length === 5 &&
    enabledDays.every((d) => d !== 'saturday' && d !== 'sunday')
      ? 'Mon-Fri'
      : enabledDays.map((d) => capitalize(d).slice(0, 3)).join(', ');

  return isOvernight
    ? `${start} - ${end} next day ${dayRange}`
    : `${start} - ${end} ${dayRange}`;
}

export interface RecurringFreezeRule {
  daysOfWeek: number[];
  startTime: string;
  endTime: string;
}

export function isInRecurringFreezeWindow(
  rule: RecurringFreezeRule,
  timezone: string,
  now: Date,
): boolean {
  const nowInTz = toZonedTime(now, timezone);
  const dayIndex = nowInTz.getDay();
  const h = String(nowInTz.getHours()).padStart(2, '0');
  const m = String(nowInTz.getMinutes()).padStart(2, '0');
  const timeStr = `${h}:${m}`;

  if (!rule.daysOfWeek.includes(dayIndex)) return false;

  const startDayIdx = rule.daysOfWeek[0];
  const endDayIdx = rule.daysOfWeek[rule.daysOfWeek.length - 1];

  if (rule.daysOfWeek.length === 1) {
    if (rule.startTime <= rule.endTime) {
      return timeStr >= rule.startTime && timeStr < rule.endTime;
    }
    return timeStr >= rule.startTime || timeStr < rule.endTime;
  }

  if (dayIndex === startDayIdx) return timeStr >= rule.startTime;
  if (dayIndex === endDayIdx) return timeStr < rule.endTime;
  return true;
}
