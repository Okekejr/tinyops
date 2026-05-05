'use client';

import { useMemo, useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { CalendarClock } from 'lucide-react';
import { Tooltip } from '@/components/ui/tooltip';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { FreezeWindow } from '@tinyops/shared';
import Link from 'next/link';

interface BusinessHoursDay {
  enabled: boolean;
  start: string;
  end: string;
}

interface ScheduleTimelineProps {
  businessHours: Record<string, BusinessHoursDay> | null;
  freezeWindows: FreezeWindow[];
  timezone: string;
  loading?: boolean;
  timezoneError?: boolean;
}

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;
const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const HOUR_MARKS = [0, 6, 12, 18, 24];
const TIMELINE_HEIGHT = 200;

function timeToPercent(time: string | undefined): number {
  if (!time || !time.includes(':')) return 0;
  const [h, m] = time.split(':').map(Number);
  if (isNaN(h)) return 0;
  const hours = Math.min(Math.max(h, 0), 24);
  const minutes = isNaN(m) ? 0 : Math.min(Math.max(m, 0), 59);
  return ((hours + minutes / 60) / 24) * 100;
}

function formatHour(h: number): string {
  if (h === 0 || h === 24) return '12a';
  if (h === 12) return '12p';
  return h < 12 ? `${h}a` : `${h - 12}p`;
}

function getCurrentDayIndex(timezone: string): number {
  try {
    const dayStr = new Intl.DateTimeFormat('en', { weekday: 'long', timeZone: timezone }).format(new Date());
    return DAYS.indexOf(dayStr.toLowerCase() as (typeof DAYS)[number]);
  } catch {
    return new Date().getDay() === 0 ? 6 : new Date().getDay() - 1;
  }
}

function getCurrentTimePercent(timezone: string): number {
  try {
    const parts = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: 'numeric', hour12: false, timeZone: timezone }).formatToParts(new Date());
    const hour = Number(parts.find(p => p.type === 'hour')?.value ?? 0);
    const minute = Number(parts.find(p => p.type === 'minute')?.value ?? 0);
    return ((hour + minute / 60) / 24) * 100;
  } catch {
    const now = new Date();
    return ((now.getHours() + now.getMinutes() / 60) / 24) * 100;
  }
}

function getFreezeWindowsForDay(freezeWindows: FreezeWindow[], dayIndex: number, timezone: string): { startPercent: number; endPercent: number; name: string }[] {
  const results: { startPercent: number; endPercent: number; name: string }[] = [];

  for (const fw of freezeWindows) {
    if (fw.computedStatus === 'expired' || fw.computedStatus === 'ended_early') continue;

    if (fw.isRecurring && fw.recurrenceRule) {
      const adjustedDay = dayIndex === 6 ? 0 : dayIndex + 1;
      if (fw.recurrenceRule.daysOfWeek.includes(adjustedDay)) {
        results.push({
          startPercent: timeToPercent(fw.recurrenceRule.startTime),
          endPercent: timeToPercent(fw.recurrenceRule.endTime),
          name: fw.name,
        });
      }
    } else {
      const start = new Date(fw.startsAt);
      const end = new Date(fw.endsAt);
      try {
        const startDay = new Intl.DateTimeFormat('en', { weekday: 'long', timeZone: timezone }).format(start);
        const startIdx = DAYS.indexOf(startDay.toLowerCase() as (typeof DAYS)[number]);
        const endDay = new Intl.DateTimeFormat('en', { weekday: 'long', timeZone: timezone }).format(end);
        const endIdx = DAYS.indexOf(endDay.toLowerCase() as (typeof DAYS)[number]);

        if (startIdx === dayIndex || endIdx === dayIndex || (startIdx < dayIndex && endIdx > dayIndex)) {
          const startParts = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: 'numeric', hour12: false, timeZone: timezone }).formatToParts(start);
          const endParts = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: 'numeric', hour12: false, timeZone: timezone }).formatToParts(end);
          const sh = Number(startParts.find(p => p.type === 'hour')?.value ?? 0);
          const sm = Number(startParts.find(p => p.type === 'minute')?.value ?? 0);
          const eh = Number(endParts.find(p => p.type === 'hour')?.value ?? 0);
          const em = Number(endParts.find(p => p.type === 'minute')?.value ?? 0);

          results.push({
            startPercent: startIdx === dayIndex ? ((sh + sm / 60) / 24) * 100 : 0,
            endPercent: endIdx === dayIndex ? ((eh + em / 60) / 24) * 100 : 100,
            name: fw.name,
          });
        }
      } catch {
        // skip malformed dates
      }
    }
  }

  return results;
}

function DesktopTimeline({ businessHours, freezeWindows, timezone, timezoneError }: Omit<ScheduleTimelineProps, 'loading'> & { timezoneError?: boolean }) {
  const prefersReducedMotion = useReducedMotion();
  const [currentDay, setCurrentDay] = useState(() => getCurrentDayIndex(timezone));
  const [currentTime, setCurrentTime] = useState(() => getCurrentTimePercent(timezone));

  useEffect(() => {
    const interval = setInterval(() => {
      setCurrentDay(getCurrentDayIndex(timezone));
      setCurrentTime(getCurrentTimePercent(timezone));
    }, 60_000);
    return () => clearInterval(interval);
  }, [timezone]);

  return (
    <div className="hidden sm:block">
      {timezoneError && (
        <div className="mb-2">
          <InfoTooltip text="Timezone could not be loaded. Times shown in UTC." />
        </div>
      )}
      <div className="flex">
        <div className="w-8 shrink-0 flex flex-col justify-between pr-1 pt-0 pb-0" style={{ height: TIMELINE_HEIGHT }}>
          {HOUR_MARKS.map((h) => (
            <span key={h} className="text-2xs text-content-tertiary leading-none">{formatHour(h)}</span>
          ))}
        </div>

        <div className="flex-1 grid grid-cols-7 gap-1">
          {DAYS.map((day, dayIdx) => {
            const bh = businessHours?.[day];
            const freezes = getFreezeWindowsForDay(freezeWindows, dayIdx, timezone);
            const isToday = dayIdx === currentDay;
            const bhStart = bh?.enabled ? timeToPercent(bh.start) : 0;
            const bhEnd = bh?.enabled ? timeToPercent(bh.end) : 0;

            const isOvernight = bh?.enabled && bh.start > bh.end;
            const bhLabel = bh?.enabled
              ? isOvernight
                ? `${DAY_LABELS[dayIdx]}, ${bh.start} to ${bh.end} (overnight): Business hours active`
                : `${DAY_LABELS[dayIdx]}, ${bh.start} to ${bh.end}: Business hours active`
              : `${DAY_LABELS[dayIdx]}: No business hours`;

            const ColumnWrapper = prefersReducedMotion ? 'div' : motion.div;
            const colProps = prefersReducedMotion
              ? {}
              : { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: { delay: dayIdx * 0.06, duration: 0.3, ease: [0.25, 0.46, 0.45, 0.94] } };

            return (
              <ColumnWrapper key={day} {...colProps}>
                <div className="text-center mb-1.5">
                  <span className={cn('text-2xs font-medium', isToday ? 'text-accent' : 'text-content-tertiary')}>
                    {DAY_LABELS[dayIdx]}
                  </span>
                </div>
                <Tooltip content={bhLabel} side="top">
                  <div
                    tabIndex={0}
                    role="img"
                    aria-label={bhLabel}
                    className={cn(
                      'relative rounded-md overflow-hidden bg-surface-tertiary/30 outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
                      isToday && 'ring-1 ring-accent/20',
                    )}
                    style={{ height: TIMELINE_HEIGHT }}
                  >
                    {bh?.enabled && (() => {
                      if (!isOvernight) {
                        return (
                          <div
                            className="absolute inset-x-0 bg-success/15 rounded-sm"
                            style={{ top: `${bhStart}%`, height: `${bhEnd - bhStart}%` }}
                          />
                        );
                      }
                      return (
                        <>
                          <div
                            className="absolute inset-x-0 bg-success/15 rounded-t-sm"
                            style={{ top: `${bhStart}%`, height: `${100 - bhStart}%` }}
                          />
                          <div
                            className="absolute inset-x-0 bg-success/15 rounded-b-sm"
                            style={{ top: '0%', height: `${bhEnd}%` }}
                          />
                          <div
                            className="absolute inset-x-0 h-px bg-accent/30 z-[5]"
                            style={{ top: '0%' }}
                            aria-hidden="true"
                          />
                        </>
                      );
                    })()}

                    {freezes.map((fw, fwIdx) => (
                      <Tooltip key={fwIdx} content={`Freeze: ${fw.name}`} side="right">
                        <div
                          aria-label={`${DAY_LABELS[dayIdx]}: Freeze window "${fw.name}"`}
                          className="absolute inset-x-0 z-10 rounded-sm"
                          style={{
                            top: `${fw.startPercent}%`,
                            height: `${Math.max(fw.endPercent - fw.startPercent, 2)}%`,
                            background: 'repeating-linear-gradient(135deg, rgb(var(--status-warning) / 0.2), rgb(var(--status-warning) / 0.2) 2px, rgb(var(--status-warning) / 0.08) 2px, rgb(var(--status-warning) / 0.08) 4px)',
                          }}
                        />
                      </Tooltip>
                    ))}

                    {isToday && (
                      <div
                        className="absolute inset-x-0 z-20 flex items-center"
                        style={{ top: `${currentTime}%` }}
                      >
                        <div className="h-0.5 flex-1 bg-danger/60" />
                        <div className="h-1.5 w-1.5 rounded-full bg-danger shrink-0 -ml-px" />
                      </div>
                    )}
                  </div>
                </Tooltip>
              </ColumnWrapper>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function MobileTimeline({ businessHours, freezeWindows, timezone }: Omit<ScheduleTimelineProps, 'loading'>) {
  const currentDay = getCurrentDayIndex(timezone);

  return (
    <div className="sm:hidden space-y-2">
      {DAYS.map((day, dayIdx) => {
        const bh = businessHours?.[day];
        const freezes = getFreezeWindowsForDay(freezeWindows, dayIdx, timezone);
        const isToday = dayIdx === currentDay;

        return (
          <div key={day} className={cn('flex items-center gap-3 rounded-lg px-3 py-2', isToday && 'bg-accent/5')}>
            <span className={cn('text-xs font-medium w-8', isToday ? 'text-accent' : 'text-content-tertiary')}>
              {DAY_LABELS[dayIdx]}
            </span>
            {bh?.enabled ? (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-success shrink-0" />
                <span className="text-xs text-content-secondary">
                  {bh.start} - {bh.end}
                  {bh.start > bh.end && (
                    <span className="text-2xs text-accent ml-1">(overnight)</span>
                  )}
                </span>
              </>
            ) : (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-content-tertiary/40 shrink-0" />
                <span className="text-xs text-content-tertiary">No hours set</span>
              </>
            )}
            {freezes.length > 0 && (
              <span className="text-2xs text-warning ml-auto">
                {freezes.length} freeze{freezes.length > 1 ? 's' : ''}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function ScheduleTimeline({ businessHours, freezeWindows, timezone, loading, timezoneError }: ScheduleTimelineProps) {
  const hasData = businessHours !== null || freezeWindows.length > 0;

  if (loading) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary/30 p-4">
        <div className="hidden sm:grid grid-cols-7 gap-1">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className="space-y-1.5">
              <Skeleton className="h-3 w-8 mx-auto" />
              <Skeleton height={TIMELINE_HEIGHT} className="w-full rounded-md" />
            </div>
          ))}
        </div>
        <div className="sm:hidden space-y-2">
          {Array.from({ length: 7 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full rounded-lg" />
          ))}
        </div>
      </div>
    );
  }

  if (!hasData) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary/30 p-8 flex flex-col items-center text-center">
        <CalendarClock className="h-8 w-8 text-content-tertiary mb-3" />
        <p className="text-sm text-content-secondary mb-1">No schedule configured</p>
        <p className="text-xs text-content-tertiary mb-4">Set up business hours to see when your rules are active.</p>
        <Link href="/schedules">
          <Button variant="secondary" size="sm">Set up business hours</Button>
        </Link>
      </div>
    );
  }

  return (
    <div
      role="img"
      aria-label="Weekly schedule overview"
      className="rounded-xl border border-edge bg-surface-secondary/30 p-4"
    >
      <DesktopTimeline businessHours={businessHours} freezeWindows={freezeWindows} timezone={timezone} timezoneError={timezoneError} />
      <MobileTimeline businessHours={businessHours} freezeWindows={freezeWindows} timezone={timezone} />
    </div>
  );
}
