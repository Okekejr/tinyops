'use client';

import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import { cn } from '@/lib/utils';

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

interface Props {
  onClose: () => void;
  onCreated: () => void;
}

export function QuickFreezePopover({ onClose, onCreated }: Props) {
  const [selected, setSelected] = useState<number | null>(null);
  const [customMinutes, setCustomMinutes] = useState('');
  const [showCustom, setShowCustom] = useState(false);
  const [reason, setReason] = useState('');
  const [showReason, setShowReason] = useState(false);
  const [activating, setActivating] = useState(false);
  const [orgTimezone, setOrgTimezone] = useState('UTC');
  const [tomorrow9amMinutes, setTomorrow9amMinutes] = useState(0);
  const [affectedCount, setAffectedCount] = useState<number | null>(null);

  useEffect(() => {
    Promise.all([
      apiClient.getTimezone(),
      apiClient.getRules(),
    ]).then(([tz, rulesRes]) => {
      setOrgTimezone(tz.timezone);
      setTomorrow9amMinutes(minutesUntilTomorrow9am(tz.timezone));
      const count = (rulesRes.data ?? []).filter((r) => {
        const guard = (r as unknown as { scheduleGuard: Record<string, unknown> | null }).scheduleGuard;
        return guard?.excludeFreezeWindows;
      }).length;
      setAffectedCount(count);
    }).catch((e) => {
      console.error(e);
      setTomorrow9amMinutes(minutesUntilTomorrow9am('UTC'));
      setAffectedCount(0);
    });
  }, []);

  const durations = [
    ...FIXED_DURATIONS,
    { label: `Until tomorrow 9am (${orgTimezone})`, minutes: tomorrow9amMinutes || minutesUntilTomorrow9am('UTC') },
  ];

  const effectiveMinutes = showCustom ? parseInt(customMinutes, 10) || 0 : selected;

  const handleActivate = async () => {
    if (!effectiveMinutes || effectiveMinutes <= 0) return;
    setActivating(true);
    try {
      await apiClient.quickFreeze(effectiveMinutes, reason || undefined);
      const label = showCustom ? `${effectiveMinutes}m` : (durations.find((d) => d.minutes === selected)?.label ?? `${effectiveMinutes}m`);
      toast.success('Freeze activated', {
        duration: 8000,
        description: `All freeze-aware rules are paused for ${label}.`,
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
      className="absolute right-0 top-10 z-20 w-80 rounded-xl border border-edge bg-surface-primary p-4 shadow-xl"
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
            onClick={() => { setSelected(d.minutes); setShowCustom(false); }}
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
          onClick={() => setShowCustom(!showCustom)}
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
        <div className="flex items-center gap-2 mb-3">
          <input
            type="number"
            min="1"
            value={customMinutes}
            onChange={(e) => setCustomMinutes(e.target.value)}
            placeholder="Minutes"
            className="w-24 h-8 px-2.5 rounded-lg bg-surface-secondary border border-edge text-xs text-content-primary focus:outline-none focus:ring-2 focus:ring-accent/30"
          />
          <span className="text-2xs text-content-tertiary">minutes</span>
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
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Release deployment"
          className="w-full h-8 px-2.5 rounded-lg bg-surface-secondary border border-edge text-xs text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 mb-3"
        />
      )}

      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
        <Button variant="danger" size="sm" onClick={handleActivate} disabled={!effectiveMinutes || effectiveMinutes <= 0 || activating}>
          {activating ? 'Activating...' : 'Activate Freeze'}
        </Button>
      </div>
    </motion.div>
  );
}
