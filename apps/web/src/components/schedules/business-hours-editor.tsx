'use client';

import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';
import { formatErrorForUser } from '@/lib/format-error';
import { cn } from '@/lib/utils';
import type { BusinessHoursSchedule } from '@tinyops/shared';
import Link from 'next/link';

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;
const DAY_LABELS: Record<string, string> = {
  monday: 'Monday', tuesday: 'Tuesday', wednesday: 'Wednesday',
  thursday: 'Thursday', friday: 'Friday', saturday: 'Saturday', sunday: 'Sunday',
};

const STANDARD_SCHEDULE: BusinessHoursSchedule = Object.fromEntries(
  DAYS.map((d) => [d, { enabled: !['saturday', 'sunday'].includes(d), start: '09:00', end: '17:00' }]),
);

const EXTENDED_SCHEDULE: BusinessHoursSchedule = Object.fromEntries(
  DAYS.map((d) => [d, { enabled: d !== 'sunday', start: '08:00', end: '19:00' }]),
);

function emptySchedule(): BusinessHoursSchedule {
  return Object.fromEntries(DAYS.map((d) => [d, { enabled: false, start: '09:00', end: '17:00' }]));
}

const inputClass =
  'h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all';

export function BusinessHoursEditor() {
  const [schedule, setSchedule] = useState<BusinessHoursSchedule>(emptySchedule());
  const [timezone, setTimezone] = useState('UTC');
  const [currentTime, setCurrentTime] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const [bhData, tzData] = await Promise.all([
          apiClient.getBusinessHours(),
          apiClient.getTimezone(),
        ]);
        setTimezone(tzData.timezone);
        if (bhData.schedule) {
          setSchedule(bhData.schedule);
        }
      } catch {
        // use defaults
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    const update = () => {
      try {
        setCurrentTime(
          new Date().toLocaleTimeString('en-US', { timeZone: timezone, hour: '2-digit', minute: '2-digit' }),
        );
      } catch {
        setCurrentTime('');
      }
    };
    update();
    const id = setInterval(update, 60_000);
    return () => clearInterval(id);
  }, [timezone]);

  const updateDay = (day: string, field: string, value: string | boolean) => {
    setSchedule((prev) => ({
      ...prev,
      [day]: { ...prev[day], [field]: value },
    }));
    setDirty(true);
    setSaved(false);
  };

  const applyPreset = (preset: BusinessHoursSchedule) => {
    setSchedule(preset);
    setDirty(true);
    setSaved(false);
  };

  const copyToWeekdays = (sourceDay: string) => {
    const source = schedule[sourceDay];
    setSchedule((prev) => {
      const next = { ...prev };
      for (const d of ['monday', 'tuesday', 'wednesday', 'thursday', 'friday']) {
        next[d] = { ...source };
      }
      return next;
    });
    setDirty(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await apiClient.setTimezone(timezone);
      await apiClient.upsertBusinessHours(schedule);
      setDirty(false);
      setSaved(true);
      toast.success('Business hours saved. Changes may take up to a minute to apply to running rules.');
    } catch (e) {
      toast.error(formatErrorForUser(e));
    } finally {
      setSaving(false);
    }
  };

  const detectedTz = typeof Intl !== 'undefined'
    ? Intl.DateTimeFormat().resolvedOptions().timeZone
    : 'UTC';

  if (loading) {
    return (
      <div className="space-y-3">
        {DAYS.map((d) => (
          <div key={d} className="h-10 rounded-lg bg-surface-secondary animate-pulse" />
        ))}
      </div>
    );
  }

  const firstConfiguredDay = DAYS.find((d) => schedule[d]?.enabled);

  return (
    <div className="space-y-6">
      <div className="flex gap-2">
        {[
          { label: 'Standard 9-5', preset: STANDARD_SCHEDULE },
          { label: 'Extended 8-7', preset: EXTENDED_SCHEDULE },
        ].map(({ label, preset }) => (
          <button
            key={label}
            type="button"
            onClick={() => applyPreset(preset)}
            className="rounded-lg px-3 py-1.5 text-xs bg-surface-tertiary text-content-secondary hover:text-content-primary border border-transparent hover:border-edge transition-colors"
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-4">
        <label className="text-xs text-content-secondary">Timezone</label>
        <select
          value={timezone}
          onChange={(e) => { setTimezone(e.target.value); setDirty(true); setSaved(false); }}
          className={cn(inputClass, 'w-64')}
        >
          {timezone !== detectedTz && <option value={timezone}>{timezone}</option>}
          <option value={detectedTz}>{detectedTz}</option>
          {['UTC', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'Europe/London', 'Europe/Berlin', 'Asia/Tokyo', 'Asia/Shanghai', 'Australia/Sydney']
            .filter((tz) => tz !== timezone && tz !== detectedTz)
            .map((tz) => <option key={tz} value={tz}>{tz}</option>)}
        </select>
        {currentTime && (
          <span className="text-xs text-content-tertiary">
            Current time: <span className="text-content-secondary font-medium">{currentTime}</span>
          </span>
        )}
      </div>

      <div className="space-y-1.5">
        {DAYS.map((day) => {
          const d = schedule[day];
          return (
            <div key={day} className={cn('flex items-center gap-3 rounded-lg px-3 py-2', !d?.enabled && 'opacity-50')}>
              <label className="flex items-center gap-2 w-28">
                <input
                  type="checkbox"
                  checked={d?.enabled ?? false}
                  onChange={(e) => updateDay(day, 'enabled', e.target.checked)}
                  className="rounded border-edge accent-accent"
                />
                <span className="text-sm text-content-primary">{DAY_LABELS[day]}</span>
              </label>
              {d?.enabled ? (
                <>
                  <input
                    type="time"
                    value={d.start}
                    onChange={(e) => updateDay(day, 'start', e.target.value)}
                    className={cn(inputClass, 'w-28')}
                    aria-label={`${DAY_LABELS[day]} start time`}
                  />
                  <span className="text-content-tertiary text-xs">to</span>
                  <input
                    type="time"
                    value={d.end}
                    onChange={(e) => updateDay(day, 'end', e.target.value)}
                    className={cn(inputClass, 'w-28')}
                    aria-label={`${DAY_LABELS[day]} end time`}
                  />
                  {d.start >= d.end && (
                    <span className="text-2xs text-danger">End must be after start</span>
                  )}
                </>
              ) : (
                <span className="text-xs text-content-tertiary">Off</span>
              )}
            </div>
          );
        })}
      </div>

      {firstConfiguredDay && (
        <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }}>
          <button
            type="button"
            onClick={() => copyToWeekdays(firstConfiguredDay)}
            className="text-xs text-accent hover:text-accent-muted transition-colors"
          >
            Copy {DAY_LABELS[firstConfiguredDay]}&apos;s hours to all weekdays
          </button>
        </motion.div>
      )}

      <div className="flex items-center gap-3">
        <Button onClick={handleSave} disabled={!dirty || saving}>
          {saving ? 'Saving...' : 'Save Changes'}
        </Button>
        {saved && (
          <span className="text-xs text-content-tertiary">
            Enable on your rules to start using them.{' '}
            <Link href="/rules" className="text-accent hover:underline">Go to Rules</Link>
          </span>
        )}
      </div>
    </div>
  );
}
