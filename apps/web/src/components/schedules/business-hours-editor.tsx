'use client';

import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import { cn } from '@/lib/utils';
import { Tooltip } from '@/components/ui/tooltip';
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

const NIGHT_SHIFT_SCHEDULE: BusinessHoursSchedule = Object.fromEntries(
  DAYS.map((d) => [d, { enabled: !['saturday', 'sunday'].includes(d), start: '22:00', end: '06:00' }]),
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
      setTimeout(() => setSaved(false), 3000);
    } catch (e) {
      showErrorToast(e);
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
          { label: 'Night shift 22-6', preset: NIGHT_SHIFT_SCHEDULE },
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
        <NativeSelect
          value={timezone}
          onChange={(e) => { setTimezone(e.target.value); setDirty(true); setSaved(false); }}
          size="md"
          className="w-64"
        >
          {timezone !== detectedTz && <option value={timezone}>{timezone}</option>}
          <option value={detectedTz}>{detectedTz}</option>
          {['UTC', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'Europe/London', 'Europe/Berlin', 'Asia/Tokyo', 'Asia/Shanghai', 'Australia/Sydney']
            .filter((tz) => tz !== timezone && tz !== detectedTz)
            .map((tz) => <option key={tz} value={tz}>{tz}</option>)}
        </NativeSelect>
        {currentTime && (
          <span className="text-xs text-content-tertiary">
            Current time: <span className="text-content-secondary font-medium">{currentTime}</span>
          </span>
        )}
        {timezone !== detectedTz && (
          <span className="text-2xs text-warning flex items-center gap-1">
            <AlertTriangle className="h-3 w-3" />
            Differs from your local time ({detectedTz})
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
                    aria-describedby={`duration-${day}`}
                  />
                  {d.start >= d.end && d.start !== d.end && (
                    <Tooltip content={`Active from ${d.start} ${DAY_LABELS[day]} through midnight to ${d.end} the next morning`}>
                      <span className="text-2xs text-accent font-medium cursor-help">
                        Ends next day
                      </span>
                    </Tooltip>
                  )}
                  {d.start === d.end && (
                    <span className="text-2xs text-warning">
                      Start and end are the same
                    </span>
                  )}
                  {d.start !== d.end && (() => {
                    const [sh, sm] = d.start.split(':').map(Number);
                    const [eh, em] = d.end.split(':').map(Number);
                    if (Number.isNaN(sh) || Number.isNaN(sm) || Number.isNaN(eh) || Number.isNaN(em)) return null;
                    const startMin = sh * 60 + sm;
                    const endMin = eh * 60 + em;
                    const isOvernight = startMin >= endMin;
                    const duration = isOvernight ? (1440 - startMin) + endMin : endMin - startMin;
                    if (duration <= 0) return null;
                    const hours = Math.floor(duration / 60);
                    const mins = duration % 60;
                    const label = hours > 0
                      ? `${hours}h${mins > 0 ? ` ${mins}m` : ''}`
                      : `${mins}m`;
                    if (duration < 120 || isOvernight) {
                      const isWarning = duration < 30;
                      return (
                        <span
                          id={`duration-${day}`}
                          className={cn('text-2xs font-mono', isWarning ? 'text-warning' : 'text-content-tertiary')}
                          role="status"
                        >
                          {label} window
                        </span>
                      );
                    }
                    return null;
                  })()}
                </>
              ) : (
                <span className="text-xs text-content-tertiary">Off</span>
              )}
            </div>
          );
        })}
      </div>

      {DAYS.some((day) => {
        const d = schedule[day];
        return d?.enabled && d.start > d.end;
      }) && (
        <p className="text-2xs text-content-tertiary mt-2 ml-3">
          Overnight schedules run from the start time through midnight to the end time the following morning.
        </p>
      )}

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

      <details className="mt-4 rounded-lg border border-edge bg-surface-secondary/20 px-4 py-3">
        <summary className="text-xs text-content-secondary cursor-pointer hover:text-content-primary select-none">
          Test this schedule
        </summary>
        <ScheduleTester dirty={dirty} />
      </details>

      <div className="flex items-center gap-3">
        <Button onClick={handleSave} disabled={!dirty || saving}>
          {saving ? 'Saving...' : 'Save Changes'}
        </Button>
        {saved && (
          <motion.span
            initial={{ opacity: 0, x: -4 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0 }}
            className="text-xs text-success flex items-center gap-1.5"
          >
            <span>Saved ✓</span>
            <span className="text-content-tertiary">
              Enable on your rules to start using them.{' '}
              <Link href="/rules" className="text-accent hover:underline">Go to Rules</Link>
            </span>
          </motion.span>
        )}
      </div>
    </div>
  );
}

function ScheduleTester({ dirty }: { dirty: boolean }) {
  const [testTime, setTestTime] = useState('');
  const [testDay, setTestDay] = useState(new Date().getDay());
  const [result, setResult] = useState<{ isBusinessHours: boolean; reason: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);

  const runTest = async () => {
    if (!testTime) return;
    setTesting(true);
    setError(null);
    try {
      const res = await apiClient.simulateBusinessHours(testTime, testDay);
      setResult(res);
    } catch {
      setError('Could not test schedule. Try again.');
      setResult(null);
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="mt-3 space-y-2">
      {dirty && (
        <p className="text-2xs text-warning">
          You have unsaved changes. Test results reflect the last saved schedule.
        </p>
      )}
      <div className="flex items-center gap-2">
        <NativeSelect value={testDay} onChange={(e) => setTestDay(Number(e.target.value))} size="md" className="w-28">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => (
            <option key={i} value={i}>{d}</option>
          ))}
        </NativeSelect>
        <input type="time" value={testTime} onChange={(e) => setTestTime(e.target.value)} className={cn(inputClass, 'w-28')} />
        <button type="button" onClick={runTest} disabled={!testTime || testing} className="text-xs text-accent hover:text-accent-muted disabled:opacity-50 transition-colors">
          {testing ? 'Testing...' : 'Test'}
        </button>
      </div>
      {error && (
        <p className="text-2xs text-danger">{error}</p>
      )}
      {result && !error && (
        <p className={cn('text-2xs', result.isBusinessHours ? 'text-success' : 'text-content-tertiary')}>
          {result.isBusinessHours ? 'Within business hours' : 'Outside business hours'}
          <span className="text-content-quaternary ml-1">— {result.reason}</span>
        </p>
      )}
    </div>
  );
}
