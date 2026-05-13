'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { X, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { apiClient, ApiError } from '@/lib/api-client';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import { cn } from '@/lib/utils';
import { createFreezeWindowSchema } from '@tinyops/shared';
import type { FreezeWindow } from '@tinyops/shared';

const inputClass =
  'w-full h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all';

const DAY_OPTIONS = [
  { label: 'Sunday', value: 0 },
  { label: 'Monday', value: 1 },
  { label: 'Tuesday', value: 2 },
  { label: 'Wednesday', value: 3 },
  { label: 'Thursday', value: 4 },
  { label: 'Friday', value: 5 },
  { label: 'Saturday', value: 6 },
];

interface Props {
  onClose: () => void;
  onCreated: () => void;
  editWindow?: FreezeWindow | null;
  windowCount?: { total: number; max: number } | null;
}

export function FreezeWindowForm({ onClose, onCreated, editWindow, windowCount }: Props) {
  const [name, setName] = useState(editWindow?.name ?? '');
  const [description, setDescription] = useState(editWindow?.description ?? '');
  const [type, setType] = useState<'one-time' | 'recurring'>(editWindow?.isRecurring ? 'recurring' : 'one-time');
  const [startsAt, setStartsAt] = useState(
    editWindow?.startsAt ? new Date(editWindow.startsAt).toISOString().slice(0, 16) : '',
  );
  const [endsAt, setEndsAt] = useState(
    editWindow?.endsAt ? new Date(editWindow.endsAt).toISOString().slice(0, 16) : '',
  );
  const [startDay, setStartDay] = useState(5);
  const [startTime, setStartTime] = useState('16:00');
  const [endDay, setEndDay] = useState(1);
  const [endTime, setEndTime] = useState('09:00');
  const [creating, setCreating] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [orgTimezone, setOrgTimezone] = useState<string | null>(null);
  const [affectedCount, setAffectedCount] = useState<number | null>(null);

  const shouldReduceMotion = useReducedMotion();
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      apiClient.getTimezone(),
      apiClient.getRules(),
    ]).then(([tz, rulesRes]) => {
      if (cancelled) return;
      setOrgTimezone(tz.timezone);
      const count = (rulesRes.data ?? []).filter((r) => {
        const guard = (r as unknown as { scheduleGuard: Record<string, unknown> | null }).scheduleGuard;
        return guard?.excludeFreezeWindows;
      }).length;
      setAffectedCount(count);
    }).catch(() => { setOrgTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone); });
    return () => { cancelled = true; };
  }, []);

  const isDirty = editWindow
    ? name !== (editWindow.name ?? '') || description !== (editWindow.description ?? '')
      || startsAt !== (editWindow.startsAt ? new Date(editWindow.startsAt).toISOString().slice(0, 16) : '')
      || endsAt !== (editWindow.endsAt ? new Date(editWindow.endsAt).toISOString().slice(0, 16) : '')
    : !!(name && (description || startsAt || endsAt));

  const stableHandleClose = useCallback(() => {
    if (isDirty) { setShowDiscardConfirm(true); return; }
    onClose();
  }, [isDirty, onClose]);

  useEffect(() => {
    cancelRef.current?.focus();
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !creating && !showDiscardConfirm) stableHandleClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [creating, showDiscardConfirm, stableHandleClose]);

  const clearFieldError = (field: string) => {
    setFieldErrors((prev) => { const { [field]: _, ...rest } = prev; return rest; });
  };

  const validateName = () => {
    if (!name.trim()) {
      setFieldErrors((prev) => ({ ...prev, name: 'Name is required' }));
    } else if (name.length > 100) {
      setFieldErrors((prev) => ({ ...prev, name: 'Name must be 100 characters or fewer' }));
    } else {
      clearFieldError('name');
    }
  };

  const validateDescription = () => {
    if (description.length > 500) {
      setFieldErrors((prev) => ({ ...prev, description: 'Description must be 500 characters or fewer' }));
    } else {
      clearFieldError('description');
    }
  };

  const isRecurringValid = startTime && endTime
    && !(startDay === endDay && startTime === endTime)
    && !(startDay === endDay && startTime > endTime);

  const isValid = name.trim() && name.length <= 100 && (
    type === 'one-time'
      ? startsAt && endsAt && new Date(endsAt) > new Date(startsAt) && new Date(endsAt) > new Date()
      : isRecurringValid
  );

  const summary = type === 'recurring'
    ? `Active every ${DAY_OPTIONS[startDay].label} ${startTime} through ${DAY_OPTIONS[endDay].label} ${endTime}`
    : '';

  const handleSubmit = async () => {
    try {
      let payload: Record<string, unknown>;
      if (type === 'one-time') {
        payload = {
          name,
          description: description || undefined,
          startsAt: new Date(startsAt).toISOString(),
          endsAt: new Date(endsAt).toISOString(),
        };
      } else {
        const daysInRange: number[] = [];
        let d = startDay;
        while (d !== endDay) {
          daysInRange.push(d);
          d = (d + 1) % 7;
        }
        daysInRange.push(endDay);

        const now = new Date();
        const startsAtDate = new Date(now);
        startsAtDate.setHours(23, 59, 59, 999);
        const endsAtDate = new Date(startsAtDate.getTime() + 365 * 24 * 60 * 60 * 1000);

        payload = {
          name,
          description: description || undefined,
          startsAt: startsAtDate.toISOString(),
          endsAt: endsAtDate.toISOString(),
          isRecurring: true,
          recurrenceRule: {
            frequency: 'weekly',
            daysOfWeek: daysInRange,
            startTime,
            endTime,
          },
        };
      }

      const result = createFreezeWindowSchema.safeParse(payload);
      if (!result.success) {
        const errors: Record<string, string> = {};
        for (const issue of result.error.issues) {
          const key = issue.path[0] as string;
          if (!errors[key]) errors[key] = issue.message;
        }
        setFieldErrors(errors);
        return;
      }

      setCreating(true);
      if (editWindow) {
        await apiClient.updateFreezeWindow(editWindow.id, result.data as Record<string, unknown>);
        toast.success('Freeze window updated.');
      } else {
        await apiClient.createFreezeWindow(result.data as Parameters<typeof apiClient.createFreezeWindow>[0]);
        toast.success('Freeze window created. Rules that skip during freezes will respect this schedule.');
      }
      onCreated();
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        toast.error('This freeze window was deleted. Refreshing the list.');
        onCreated();
        return;
      }
      if (e instanceof ApiError && e.code === 'VALIDATION_FAILED' && e.details?.fields) {
        setFieldErrors(e.details.fields as Record<string, string>);
      } else {
        showErrorToast(e);
      }
    } finally {
      setCreating(false);
    }
  };

  const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
      onClick={stableHandleClose}
    >
      <motion.div
        initial={shouldReduceMotion ? {} : { opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={shouldReduceMotion ? { duration: 0 } : undefined}
        className="w-full max-w-md rounded-xl border border-edge bg-surface-primary p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="fw-form-title"
      >
        <div className="flex items-center justify-between mb-5">
          <h3 id="fw-form-title" className="text-sm font-semibold text-content-primary">
            {editWindow ? 'Edit Freeze Window' : 'New Freeze Window'}
          </h3>
          <button onClick={stableHandleClose} className="p-1 rounded hover:bg-surface-tertiary text-content-tertiary">
            <X className="h-4 w-4" />
          </button>
        </div>

        {editWindow?.computedStatus === 'active' && (
          <div className="rounded-lg bg-warning/5 border border-warning/20 p-2.5 mb-4">
            <p className="text-2xs text-warning">This freeze window is currently active. Changes take effect immediately.</p>
          </div>
        )}

        <div className="space-y-4">
          <div>
            <label htmlFor="fw-name" className="text-xs text-content-secondary mb-1 block">Name</label>
            <input
              id="fw-name"
              value={name}
              onChange={(e) => { setName(e.target.value); clearFieldError('name'); }}
              onBlur={validateName}
              placeholder="Holiday freeze"
              maxLength={100}
              aria-invalid={!!fieldErrors.name}
              aria-describedby={fieldErrors.name ? 'fw-name-error' : undefined}
              className={cn(inputClass, fieldErrors.name && 'border-danger/60 focus:ring-danger/30 focus:border-danger/40')}
            />
            <div className="flex justify-between mt-1">
              {fieldErrors.name
                ? <p id="fw-name-error" className="text-xs text-danger flex items-center gap-1" role="alert"><AlertCircle className="h-3 w-3 shrink-0" />{fieldErrors.name}</p>
                : <span />}
              {name.length > 70 && (
                <span className={cn('text-2xs', name.length > 90 ? 'text-warning' : 'text-content-tertiary')}>{name.length}/100</span>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="fw-desc" className="text-xs text-content-secondary mb-1 block">Description (optional)</label>
            <input
              id="fw-desc"
              value={description}
              onChange={(e) => { setDescription(e.target.value); clearFieldError('description'); }}
              onBlur={validateDescription}
              placeholder="Notes..."
              maxLength={500}
              aria-invalid={!!fieldErrors.description}
              aria-describedby={fieldErrors.description ? 'fw-desc-error' : undefined}
              className={cn(inputClass, fieldErrors.description && 'border-danger/60 focus:ring-danger/30 focus:border-danger/40')}
            />
            <div className="flex justify-between mt-1">
              {fieldErrors.description
                ? <p id="fw-desc-error" className="text-xs text-danger flex items-center gap-1" role="alert"><AlertCircle className="h-3 w-3 shrink-0" />{fieldErrors.description}</p>
                : <span />}
              {description.length > 400 && (
                <span className={cn('text-2xs', description.length > 450 ? 'text-warning' : 'text-content-tertiary')}>{description.length}/500</span>
              )}
            </div>
          </div>

          <div className="flex gap-2">
            {(['one-time', 'recurring'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => !editWindow && setType(t)}
                disabled={!!editWindow}
                title={editWindow ? 'Type cannot be changed after creation' : undefined}
                className={cn(
                  'rounded-lg px-3 py-1.5 text-xs transition-colors',
                  editWindow && 'opacity-50 cursor-not-allowed',
                  type === t
                    ? 'bg-accent/10 text-accent border border-accent/30'
                    : 'bg-surface-tertiary text-content-secondary border border-transparent',
                )}
              >
                {t === 'one-time' ? 'One-time' : 'Recurring weekly'}
              </button>
            ))}
          </div>
          {editWindow && (
            <p className="text-2xs text-content-tertiary">Type cannot be changed after creation.</p>
          )}

          {type === 'one-time' ? (
            <div className="space-y-3">
              <div>
                <label className="text-xs text-content-secondary mb-1 block">Starts</label>
                <input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} className={inputClass} />
              </div>
              <div>
                <label className="text-xs text-content-secondary mb-1 block">Ends</label>
                <input type="datetime-local" value={endsAt} min={startsAt} onChange={(e) => setEndsAt(e.target.value)} className={inputClass} />
              </div>
              {startsAt && endsAt && new Date(endsAt) > new Date(startsAt) && (
                <p className="text-2xs text-accent">
                  Duration: {(() => {
                    const ms = new Date(endsAt).getTime() - new Date(startsAt).getTime();
                    const hours = Math.floor(ms / 3_600_000);
                    const mins = Math.floor((ms % 3_600_000) / 60_000);
                    if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
                    if (hours > 0) return `${hours}h ${mins}m`;
                    return `${mins}m`;
                  })()}
                </p>
              )}
              {endsAt && startsAt && new Date(endsAt) <= new Date(startsAt) && (
                <p className="text-2xs text-danger">End must be after start</p>
              )}
              {endsAt && new Date(endsAt) <= new Date() && (
                <p className="text-2xs text-danger">End must be in the future</p>
              )}
              {orgTimezone === null ? (
                <div className="h-3 w-48 bg-surface-tertiary rounded animate-pulse" />
              ) : (
                <p className="text-2xs text-content-tertiary">
                  Times in your browser timezone ({browserTz})
                  {orgTimezone && orgTimezone !== browserTz && (
                    <span className="text-warning"> — differs from org timezone ({orgTimezone})</span>
                  )}
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <label className="text-xs text-content-secondary sm:w-12">Start</label>
                <select value={startDay} onChange={(e) => setStartDay(Number(e.target.value))} className={cn(inputClass, 'sm:w-36')}>
                  {DAY_OPTIONS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                </select>
                <span className="text-xs text-content-tertiary hidden sm:inline">at</span>
                <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className={cn(inputClass, 'sm:w-28')} />
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <label className="text-xs text-content-secondary sm:w-12">End</label>
                <select value={endDay} onChange={(e) => setEndDay(Number(e.target.value))} className={cn(inputClass, 'sm:w-36')}>
                  {DAY_OPTIONS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                </select>
                <span className="text-xs text-content-tertiary hidden sm:inline">at</span>
                <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} className={cn(inputClass, 'sm:w-28')} />
              </div>
              {summary && <p className="text-2xs text-accent">{summary}</p>}
              {type === 'recurring' && (() => {
                const daysInRange: number[] = [];
                let d = startDay;
                while (d !== endDay) { daysInRange.push(d); d = (d + 1) % 7; }
                daysInRange.push(endDay);
                const totalHours = (daysInRange.length - 1) * 24 +
                  (parseInt(endTime.split(':')[0]) - parseInt(startTime.split(':')[0]));
                return totalHours > 72 ? (
                  <p className="text-2xs text-warning">This window spans {totalHours}+ hours per week.</p>
                ) : null;
              })()}
            </div>
          )}
        </div>

        {affectedCount !== null && affectedCount > 0 && (
          <p className="text-2xs text-content-tertiary mt-4">
            {affectedCount} rule{affectedCount !== 1 ? 's' : ''} with freeze constraints will be affected.
          </p>
        )}

        {!editWindow && windowCount && windowCount.total >= windowCount.max * 0.9 && (
          <div className="rounded-lg bg-warning/5 border border-warning/20 p-2.5 mt-3">
            <p className="text-2xs text-warning">
              {windowCount.total >= windowCount.max
                ? 'You have reached the maximum number of freeze windows. Delete an existing window to create a new one.'
                : `You're approaching the freeze window limit (${windowCount.total}/${windowCount.max}).`}
            </p>
          </div>
        )}

        <div className="flex justify-end gap-2 mt-6">
          <Button ref={cancelRef} variant="ghost" size="sm" onClick={stableHandleClose}>Cancel</Button>
          <Button size="sm" onClick={handleSubmit} disabled={!isValid || creating || (!editWindow && !!windowCount && windowCount.total >= windowCount.max)}>
            {creating
              ? (editWindow ? 'Saving...' : 'Creating...')
              : (editWindow ? 'Save Changes' : 'Create Freeze Window')}
          </Button>
        </div>
      </motion.div>

      <ConfirmationModal
        open={showDiscardConfirm}
        onConfirm={onClose}
        onCancel={() => setShowDiscardConfirm(false)}
        title="Discard changes?"
        description="You have unsaved changes that will be lost."
        confirmLabel="Discard"
        confirmingLabel="Discarding..."
        variant="warning"
        subtext={null}
      />
    </div>
  );
}
