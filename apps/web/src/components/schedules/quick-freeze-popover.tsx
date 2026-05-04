'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import { cn } from '@/lib/utils';
import { quickFreezeSchema } from '@tinyops/shared';

const FIXED_DURATIONS = [
  { label: '1 hour', minutes: 60 },
  { label: '4 hours', minutes: 240 },
];

function minutesUntilTomorrow9am(timezone: string): number {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '0';
  const tzNow = new Date(`${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}`);
  const tomorrow9 = new Date(tzNow);
  tomorrow9.setDate(tomorrow9.getDate() + 1);
  tomorrow9.setHours(9, 0, 0, 0);
  return Math.ceil((tomorrow9.getTime() - tzNow.getTime()) / 60_000);
}

const formatMinutes = (m: number) =>
  m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`
  : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m`
  : `${m}m`;

interface Props {
  onClose: () => void;
  onCreated: () => void;
}

export function QuickFreezePopover({ onClose, onCreated }: Props) {
  const [selected, setSelected] = useState<number | null>(null);
  const [customValue, setCustomValue] = useState('');
  const [customUnit, setCustomUnit] = useState<'minutes' | 'hours' | 'days'>('hours');
  const [showCustom, setShowCustom] = useState(false);
  const [reason, setReason] = useState('');
  const [showReason, setShowReason] = useState(false);
  const [activating, setActivating] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [orgTimezone, setOrgTimezone] = useState('UTC');
  const [tomorrow9amMinutes, setTomorrow9amMinutes] = useState(0);
  const [affectedCount, setAffectedCount] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      apiClient.getTimezone(),
      apiClient.getRules(),
    ]).then(([tz, rulesRes]) => {
      if (cancelled) return;
      setOrgTimezone(tz.timezone);
      setTomorrow9amMinutes(minutesUntilTomorrow9am(tz.timezone));
      const count = (rulesRes.data ?? []).filter((r) => {
        const guard = (r as unknown as { scheduleGuard: Record<string, unknown> | null }).scheduleGuard;
        return guard?.excludeFreezeWindows;
      }).length;
      setAffectedCount(count);
    }).catch(() => {
      if (cancelled) return;
      setTomorrow9amMinutes(minutesUntilTomorrow9am('UTC'));
      setAffectedCount(0);
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  const durations = [
    ...FIXED_DURATIONS,
    { label: `Until tomorrow 9am (${orgTimezone})`, minutes: tomorrow9amMinutes || minutesUntilTomorrow9am('UTC') },
  ];

  const customMinutesComputed = (() => {
    const val = parseInt(customValue, 10) || 0;
    if (customUnit === 'hours') return val * 60;
    if (customUnit === 'days') return val * 1440;
    return val;
  })();
  const effectiveMinutes = showCustom ? customMinutesComputed : selected;

  const durationLabel = !showCustom && selected
    ? durations.find((d) => d.minutes === selected)?.label ?? formatMinutes(selected)
    : effectiveMinutes ? formatMinutes(effectiveMinutes) : '';

  const handleActivate = async () => {
    if (!effectiveMinutes || effectiveMinutes <= 0) return;

    const result = quickFreezeSchema.safeParse({
      durationMinutes: effectiveMinutes,
      reason: reason || undefined,
    });
    if (!result.success) {
      const firstError = result.error.issues[0]?.message ?? 'Invalid input';
      toast.error(firstError);
      return;
    }

    setActivating(true);
    try {
      await apiClient.quickFreeze(effectiveMinutes, reason || undefined);
      toast.success('Freeze activated', {
        duration: 8000,
        description: `All freeze-aware rules are paused for ${durationLabel}.`,
        action: {
          label: 'Undo',
          onClick: async () => {
            try {
              const windows = await apiClient.getFreezeWindows();
              const latest = windows.find((w) => w.computedStatus === 'active');
              if (latest) await apiClient.endFreezeWindowEarly(latest.id);
              toast.success('Freeze undone.');
            } catch { /* best effort */ }
          },
        },
      });
      onCreated();
    } catch (e) {
      showErrorToast(e);
    } finally {
      setActivating(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      className="absolute right-0 top-10 z-20 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-edge bg-surface-primary p-4 shadow-xl"
      role="dialog"
      aria-label="Quick freeze configuration"
    >
      <p className="text-xs font-medium text-content-primary mb-1">Quick Freeze</p>
      <p className="text-2xs text-content-tertiary mb-1">
        Pauses ALL rules with &quot;Skip during freeze windows&quot; enabled.
      </p>
      {affectedCount !== null && (
        <p className="text-2xs text-warning mb-3">
          {affectedCount > 0 ? `${affectedCount} rule${affectedCount !== 1 ? 's' : ''} will be affected.` : 'No rules currently use freeze window constraints.'}
        </p>
      )}

      <div className="flex flex-wrap gap-1.5 mb-2">
        {durations.map((d) => (
          <button
            key={d.label}
            type="button"
            onClick={() => { setSelected(d.minutes); setShowCustom(false); setShowConfirm(false); }}
            className={cn(
              'rounded-lg px-3 py-1.5 text-xs transition-colors',
              !showCustom && selected === d.minutes
                ? 'bg-accent/10 text-accent border border-accent/30'
                : 'bg-surface-tertiary text-content-secondary border border-transparent hover:text-content-primary',
            )}
          >
            {d.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => { setShowCustom(!showCustom); setShowConfirm(false); }}
          className={cn(
            'rounded-lg px-3 py-1.5 text-xs transition-colors',
            showCustom
              ? 'bg-accent/10 text-accent border border-accent/30'
              : 'bg-surface-tertiary text-content-secondary border border-transparent hover:text-content-primary',
          )}
        >
          Custom...
        </button>
      </div>

      {showCustom && (
        <div className="mb-3">
          <div className="flex items-center gap-2">
            <input
              type="number"
              min="1"
              max={customUnit === 'minutes' ? 43200 : customUnit === 'hours' ? 720 : 30}
              value={customValue}
              onChange={(e) => { setCustomValue(e.target.value); setShowConfirm(false); }}
              placeholder={customUnit === 'minutes' ? '60' : customUnit === 'hours' ? '4' : '2'}
              className="w-20 h-8 px-2.5 rounded-lg bg-surface-secondary border border-edge text-xs text-content-primary focus:outline-none focus:ring-2 focus:ring-accent/30"
            />
            <select
              value={customUnit}
              onChange={(e) => { setCustomUnit(e.target.value as 'minutes' | 'hours' | 'days'); setShowConfirm(false); }}
              className="h-8 px-2 rounded-lg bg-surface-secondary border border-edge text-xs text-content-primary"
            >
              <option value="minutes">minutes</option>
              <option value="hours">hours</option>
              <option value="days">days</option>
            </select>
          </div>
          {effectiveMinutes != null && effectiveMinutes > 0 && (
            <p className="text-2xs text-content-tertiary mt-1">
              = {formatMinutes(effectiveMinutes)}
              {effectiveMinutes > 43200 && (
                <span className="text-danger ml-1">Exceeds 30-day maximum</span>
              )}
            </p>
          )}
          <p className="text-2xs text-content-tertiary mt-0.5">Max: 30 days</p>
        </div>
      )}

      {!showReason ? (
        <button
          type="button"
          onClick={() => setShowReason(true)}
          className="text-2xs text-content-tertiary hover:text-content-secondary mb-3 block"
        >
          + Add reason
        </button>
      ) : (
        <div className="mb-3">
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Release deployment"
            maxLength={500}
            className="w-full h-8 px-2.5 rounded-lg bg-surface-secondary border border-edge text-xs text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30"
          />
          {reason.length > 400 && (
            <span className="text-2xs text-content-tertiary mt-0.5 block text-right">{reason.length}/500</span>
          )}
        </div>
      )}

      <AnimatePresence mode="wait">
        {!showConfirm ? (
          <motion.div key="buttons" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => setShowConfirm(true)}
              disabled={!effectiveMinutes || effectiveMinutes <= 0 || effectiveMinutes > 43200 || activating}
            >
              Activate Freeze
            </Button>
          </motion.div>
        ) : (
          <motion.div
            key="confirm"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="rounded-lg bg-warning/5 border border-warning/20 p-2.5 space-y-2"
            role="alert"
            aria-live="assertive"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0 mt-0.5" />
              <p className="text-2xs text-content-secondary">
                {affectedCount != null && affectedCount > 0
                  ? `${affectedCount} rule${affectedCount !== 1 ? 's' : ''} will be paused for ${durationLabel}.`
                  : 'No rules currently use freeze window constraints.'}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="xs" onClick={() => setShowConfirm(false)}>Cancel</Button>
              <Button variant="warning" size="xs" onClick={handleActivate} disabled={activating}>
                {activating ? 'Activating...' : 'Confirm Freeze'}
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
