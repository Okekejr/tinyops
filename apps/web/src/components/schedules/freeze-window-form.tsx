'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';
import { formatErrorForUser } from '@/lib/format-error';
import { cn } from '@/lib/utils';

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
}

export function FreezeWindowForm({ onClose, onCreated }: Props) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<'one-time' | 'recurring'>('one-time');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [startDay, setStartDay] = useState(5);
  const [startTime, setStartTime] = useState('16:00');
  const [endDay, setEndDay] = useState(1);
  const [endTime, setEndTime] = useState('09:00');
  const [creating, setCreating] = useState(false);

  const isValid = name.trim() && (
    type === 'one-time'
      ? startsAt && endsAt && new Date(endsAt) > new Date(startsAt) && new Date(endsAt) > new Date()
      : true
  );

  const summary = type === 'recurring'
    ? `Active every ${DAY_OPTIONS[startDay].label} ${startTime} through ${DAY_OPTIONS[endDay].label} ${endTime}`
    : '';

  const handleCreate = async () => {
    setCreating(true);
    try {
      if (type === 'one-time') {
        await apiClient.createFreezeWindow({
          name,
          description: description || undefined,
          startsAt: new Date(startsAt).toISOString(),
          endsAt: new Date(endsAt).toISOString(),
        });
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

        await apiClient.createFreezeWindow({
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
        });
      }
      toast.success('Freeze window created. Rules that skip during freezes will respect this schedule.');
      onCreated();
    } catch (e) {
      toast.error(formatErrorForUser(e));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="w-full max-w-md rounded-xl border border-edge bg-surface-primary p-6 shadow-xl"
      >
        <div className="flex items-center justify-between mb-5">
          <h3 className="text-sm font-semibold text-content-primary">New Freeze Window</h3>
          <button onClick={onClose} className="p-1 rounded hover:bg-surface-tertiary text-content-tertiary">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4">
          <div>
            <label className="text-xs text-content-secondary mb-1 block">Name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Holiday freeze" className={inputClass} />
          </div>

          <div>
            <label className="text-xs text-content-secondary mb-1 block">Description (optional)</label>
            <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Notes..." className={inputClass} />
          </div>

          <div className="flex gap-2">
            {(['one-time', 'recurring'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setType(t)}
                className={cn(
                  'rounded-lg px-3 py-1.5 text-xs transition-colors',
                  type === t
                    ? 'bg-accent/10 text-accent border border-accent/30'
                    : 'bg-surface-tertiary text-content-secondary border border-transparent',
                )}
              >
                {t === 'one-time' ? 'One-time' : 'Recurring weekly'}
              </button>
            ))}
          </div>

          {type === 'one-time' ? (
            <div className="space-y-3">
              <div>
                <label className="text-xs text-content-secondary mb-1 block">Starts</label>
                <input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} className={inputClass} />
              </div>
              <div>
                <label className="text-xs text-content-secondary mb-1 block">Ends</label>
                <input type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} className={inputClass} />
              </div>
              {endsAt && startsAt && new Date(endsAt) <= new Date(startsAt) && (
                <p className="text-2xs text-danger">End must be after start</p>
              )}
              {endsAt && new Date(endsAt) <= new Date() && (
                <p className="text-2xs text-danger">End must be in the future</p>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <label className="text-xs text-content-secondary w-12">Start</label>
                <select value={startDay} onChange={(e) => setStartDay(Number(e.target.value))} className={cn(inputClass, 'w-36')}>
                  {DAY_OPTIONS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                </select>
                <span className="text-xs text-content-tertiary">at</span>
                <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className={cn(inputClass, 'w-28')} />
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs text-content-secondary w-12">End</label>
                <select value={endDay} onChange={(e) => setEndDay(Number(e.target.value))} className={cn(inputClass, 'w-36')}>
                  {DAY_OPTIONS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                </select>
                <span className="text-xs text-content-tertiary">at</span>
                <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} className={cn(inputClass, 'w-28')} />
              </div>
              {summary && <p className="text-2xs text-accent">{summary}</p>}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 mt-6">
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" onClick={handleCreate} disabled={!isValid || creating}>
            {creating ? 'Creating...' : 'Create Freeze Window'}
          </Button>
        </div>
      </motion.div>
    </div>
  );
}
