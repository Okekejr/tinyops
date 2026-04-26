'use client';

import { cn } from '@/lib/utils';
import { Clock, Webhook, RefreshCw } from 'lucide-react';
import { motion } from 'framer-motion';

const triggers = [
  {
    type: 'schedule' as const,
    label: 'Schedule',
    description: 'Run on a cron schedule',
    icon: Clock,
  },
  {
    type: 'webhook' as const,
    label: 'Webhook',
    description: 'Run when an event fires',
    icon: Webhook,
  },
  {
    type: 'poll' as const,
    label: 'Poll',
    description: 'Check at regular intervals',
    icon: RefreshCw,
  },
];

const cronPresets = [
  { label: 'Every hour', value: '0 * * * *' },
  { label: 'Daily at 9am', value: '0 9 * * *' },
  { label: 'Weekly Monday 9am', value: '0 9 * * 1' },
  { label: 'Every 6 hours', value: '0 */6 * * *' },
];

const pollIntervals = ['5m', '15m', '30m', '1h', '6h', '12h', '24h'];

const webhookEvents = [
  'github.pull_request.opened',
  'github.pull_request.closed',
  'github.push',
  'github.issues.opened',
  'github.workflow_run.completed',
];

interface TriggerPickerProps {
  triggerType: string;
  triggerConfig: Record<string, string>;
  onChange: (type: string, config: Record<string, string>) => void;
}

export function TriggerPicker({ triggerType, triggerConfig, onChange }: TriggerPickerProps) {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-3 gap-3">
        {triggers.map((t) => (
          <button
            key={t.type}
            onClick={() => onChange(t.type, {})}
            className={cn(
              'relative flex flex-col items-center gap-3 rounded-xl border p-5 transition-all duration-200',
              triggerType === t.type
                ? 'border-accent bg-accent/5 ring-1 ring-accent/20'
                : 'border-edge hover:border-edge-secondary hover:bg-surface-secondary/50',
            )}
          >
            {triggerType === t.type && (
              <motion.div
                layoutId="trigger-selected"
                className="absolute inset-0 rounded-xl border border-accent/30"
                transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }}
              />
            )}
            <t.icon className={cn(
              'relative z-10 h-5 w-5',
              triggerType === t.type ? 'text-accent' : 'text-content-tertiary',
            )} />
            <div className="relative z-10 text-center">
              <p className={cn(
                'text-sm font-medium',
                triggerType === t.type ? 'text-content-primary' : 'text-content-secondary',
              )}>
                {t.label}
              </p>
              <p className="text-2xs text-content-tertiary mt-0.5">{t.description}</p>
            </div>
          </button>
        ))}
      </div>

      {triggerType === 'schedule' && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-3">
          <label className="text-xs font-medium text-content-secondary">Cron Expression</label>
          <div className="flex flex-wrap gap-2 mb-3">
            {cronPresets.map((p) => (
              <button
                key={p.value}
                onClick={() => onChange('schedule', { cron: p.value })}
                className={cn(
                  'rounded-lg px-3 py-1.5 text-xs transition-colors',
                  triggerConfig.cron === p.value
                    ? 'bg-accent/10 text-accent border border-accent/30'
                    : 'bg-surface-tertiary text-content-secondary hover:text-content-primary',
                )}
              >
                {p.label}
              </button>
            ))}
          </div>
          <input
            type="text"
            placeholder="0 9 * * *"
            value={triggerConfig.cron ?? ''}
            onChange={(e) => onChange('schedule', { cron: e.target.value })}
            className="w-full h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm font-mono text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
          />
        </motion.div>
      )}

      {triggerType === 'webhook' && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-3">
          <label className="text-xs font-medium text-content-secondary">Webhook Event</label>
          <select
            value={triggerConfig.event ?? ''}
            onChange={(e) => onChange('webhook', { event: e.target.value })}
            className="w-full h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
          >
            <option value="">Select an event...</option>
            {webhookEvents.map((e) => (
              <option key={e} value={e}>{e}</option>
            ))}
          </select>
        </motion.div>
      )}

      {triggerType === 'poll' && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-3">
          <label className="text-xs font-medium text-content-secondary">Poll Interval</label>
          <div className="flex flex-wrap gap-2">
            {pollIntervals.map((interval) => (
              <button
                key={interval}
                onClick={() => onChange('poll', { interval })}
                className={cn(
                  'rounded-lg px-4 py-2 text-sm transition-colors',
                  triggerConfig.interval === interval
                    ? 'bg-accent/10 text-accent border border-accent/30'
                    : 'bg-surface-tertiary text-content-secondary hover:text-content-primary',
                )}
              >
                {interval}
              </button>
            ))}
          </div>
        </motion.div>
      )}
    </div>
  );
}
