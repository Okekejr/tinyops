'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Clock, AlertTriangle, Sparkles } from 'lucide-react';
import { DayPicker } from '@/components/schedules/day-picker';
import { apiClient } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import Link from 'next/link';
import { TransitionHint } from '@/components/ui/transition-hint';

interface ScheduleGuardState {
  duringBusinessHours: boolean;
  excludeFreezeWindows: boolean;
  daysOfWeek: number[];
}

interface Props {
  value: ScheduleGuardState;
  onChange: (guard: ScheduleGuardState) => void;
}

const SEEN_KEY = 'tinyops_schedule_constraints_seen';

export function TimeConstraintsEditor({ value, onChange }: Props) {
  const hasAnyConstraint = value.duringBusinessHours || value.excludeFreezeWindows || value.daysOfWeek.length > 0;
  const [isFirstTime, setIsFirstTime] = useState(false);
  const [expanded, setExpanded] = useState(hasAnyConstraint);
  const [hasBusinessHours, setHasBusinessHours] = useState<boolean | null>(null);
  const [businessHoursExcludesWeekends, setBusinessHoursExcludesWeekends] = useState(false);

  useEffect(() => {
    const seen = typeof window !== 'undefined' && localStorage.getItem(SEEN_KEY);
    if (!seen && !hasAnyConstraint) {
      setIsFirstTime(true);
      setExpanded(true);
    }

    apiClient.getBusinessHours().then((bh) => {
      setHasBusinessHours(!!bh.schedule);
      if (bh.schedule) {
        const schedule = bh.schedule as Record<string, { enabled: boolean }>;
        const satOff = !schedule.saturday?.enabled;
        const sunOff = !schedule.sunday?.enabled;
        setBusinessHoursExcludesWeekends(satOff && sunOff);
      }
    }).catch((e) => { console.error(e); });
  }, [hasAnyConstraint]);

  const handleExpand = () => {
    setExpanded(!expanded);
    if (isFirstTime) {
      setIsFirstTime(false);
      if (typeof window !== 'undefined') localStorage.setItem(SEEN_KEY, '1');
    }
  };

  const toggle = (field: 'duringBusinessHours' | 'excludeFreezeWindows') => {
    onChange({ ...value, [field]: !value[field] });
    if (isFirstTime) {
      setIsFirstTime(false);
      if (typeof window !== 'undefined') localStorage.setItem(SEEN_KEY, '1');
    }
  };

  const weekdaysOnly = value.daysOfWeek.length === 5 && [1, 2, 3, 4, 5].every((d) => value.daysOfWeek.includes(d));
  const showRedundancyHint = value.duringBusinessHours && weekdaysOnly && businessHoursExcludesWeekends;

  return (
    <div className="mt-6 border-t border-edge pt-6">
      <button
        type="button"
        onClick={handleExpand}
        className="flex items-center gap-2 text-sm text-content-secondary hover:text-content-primary transition-colors"
      >
        <Clock className="h-4 w-4" />
        Timing rules{' '}
        <TransitionHint storageKey="tinyops_term_timing_seen" previousTerm="Schedule Constraints" />
        {hasAnyConstraint && (
          <span className="rounded-full bg-accent/10 text-accent text-2xs px-1.5 py-0.5">Active</span>
        )}
        {isFirstTime && !hasAnyConstraint && (
          <span className="rounded-full bg-accent/10 text-accent text-2xs px-1.5 py-0.5 flex items-center gap-0.5">
            <Sparkles className="h-2.5 w-2.5" /> New
          </span>
        )}
      </button>

      {isFirstTime && expanded && !hasAnyConstraint && (
        <p className="text-2xs text-accent mt-2 ml-6">
          Control when this rule runs — restrict to business hours, skip during freeze windows, or limit to specific days.
        </p>
      )}

      <AnimatePresence>
        {expanded && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="mt-4 space-y-3 overflow-hidden"
          >
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={value.duringBusinessHours}
                onChange={() => toggle('duringBusinessHours')}
                className="rounded border-edge accent-accent"
              />
              <span className="text-sm text-content-primary">Only run during business hours</span>
            </label>
            {value.duringBusinessHours && hasBusinessHours === false && (
              <div className="flex items-center gap-2 ml-7 text-2xs text-warning">
                <AlertTriangle className="h-3 w-3" />
                No business hours configured — this constraint won&apos;t take effect.{' '}
                <Link href="/schedules" className="text-accent hover:underline">Set up</Link>
              </div>
            )}

            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={value.excludeFreezeWindows}
                onChange={() => toggle('excludeFreezeWindows')}
                className="rounded border-edge accent-accent"
              />
              <span className="text-sm text-content-primary">Skip during freeze windows</span>
            </label>

            <div>
              <label className="flex items-center gap-3 cursor-pointer mb-2">
                <input
                  type="checkbox"
                  checked={value.daysOfWeek.length > 0}
                  onChange={() => onChange({ ...value, daysOfWeek: value.daysOfWeek.length > 0 ? [] : [1, 2, 3, 4, 5] })}
                  className="rounded border-edge accent-accent"
                />
                <span className="text-sm text-content-primary">Only on specific days</span>
              </label>
              {value.daysOfWeek.length > 0 && (
                <div className="ml-7">
                  <DayPicker
                    selected={value.daysOfWeek}
                    onChange={(days) => onChange({ ...value, daysOfWeek: days })}
                  />
                </div>
              )}
            </div>

            {showRedundancyHint && (
              <p className="text-2xs text-content-tertiary ml-7">
                Your business hours already exclude weekends, so the weekdays-only constraint is redundant here.
              </p>
            )}

            {hasAnyConstraint && (
              <p className="text-2xs text-content-tertiary ml-7">
                {buildPreviewText(value)}
              </p>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function buildPreviewText(guard: ScheduleGuardState): string {
  const parts: string[] = [];
  if (guard.duringBusinessHours) parts.push('during business hours');
  if (guard.daysOfWeek.length > 0 && guard.daysOfWeek.length < 7) {
    const days = guard.daysOfWeek.map((d) => DAY_NAMES[d]).join(', ');
    parts.push(`on ${days}`);
  }
  if (guard.excludeFreezeWindows) parts.push('excluding freeze windows');
  return parts.length > 0 ? `This rule will run ${parts.join(', ')}.` : '';
}
