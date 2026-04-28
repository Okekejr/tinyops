'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';
import { Clock, Webhook, RefreshCw, Github, Globe, ChevronDown } from 'lucide-react';
import { motion } from 'framer-motion';
import { describeCron } from '@/lib/rule-sentence';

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

const pollIntervals = [
  { value: '5m', label: '5 minutes' },
  { value: '15m', label: '15 minutes' },
  { value: '30m', label: '30 minutes' },
  { value: '1h', label: '1 hour' },
  { value: '6h', label: '6 hours' },
  { value: '12h', label: '12 hours' },
  { value: '24h', label: '24 hours' },
];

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
  const webhookSource = triggerConfig.source ?? '';
  const [showCustomCron, setShowCustomCron] = useState(
    !!(triggerConfig.cron && !cronPresets.some((p) => p.value === triggerConfig.cron)),
  );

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
          <label className="text-xs font-medium text-content-secondary">Schedule</label>
          <div className="flex flex-wrap gap-2">
            {cronPresets.map((p) => (
              <button
                key={p.value}
                onClick={() => {
                  onChange('schedule', { cron: p.value });
                  setShowCustomCron(false);
                }}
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

          {triggerConfig.cron && !showCustomCron && (
            <p className="text-xs text-content-secondary">
              → {describeCron(triggerConfig.cron)}
            </p>
          )}

          <button
            type="button"
            onClick={() => setShowCustomCron(!showCustomCron)}
            className="flex items-center gap-1.5 text-xs text-content-tertiary hover:text-content-secondary transition-colors"
          >
            <ChevronDown className={cn('h-3 w-3 transition-transform', showCustomCron && 'rotate-180')} />
            Custom schedule
          </button>

          {showCustomCron && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-2">
              <input
                type="text"
                placeholder="0 9 * * *"
                value={triggerConfig.cron ?? ''}
                onChange={(e) => onChange('schedule', { cron: e.target.value })}
                className="w-full h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm font-mono text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
              />
              {triggerConfig.cron && (
                <p className="text-xs text-content-secondary">
                  → {describeCron(triggerConfig.cron)}
                </p>
              )}
            </motion.div>
          )}
        </motion.div>
      )}

      {triggerType === 'webhook' && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
          <label className="text-xs font-medium text-content-secondary">Webhook Source</label>
          <div className="grid grid-cols-2 gap-3">
            <button
              onClick={() => onChange('webhook', { source: 'github', event: triggerConfig.event ?? '' })}
              className={cn(
                'relative flex flex-col items-center gap-2.5 rounded-xl border p-4 transition-all duration-200',
                webhookSource === 'github'
                  ? 'border-accent bg-accent/5 ring-1 ring-accent/20'
                  : 'border-edge hover:border-edge-secondary hover:bg-surface-secondary/50',
              )}
            >
              <Github className={cn(
                'h-5 w-5',
                webhookSource === 'github' ? 'text-accent' : 'text-content-tertiary',
              )} />
              <div className="text-center">
                <p className={cn(
                  'text-sm font-medium',
                  webhookSource === 'github' ? 'text-content-primary' : 'text-content-secondary',
                )}>GitHub Events</p>
                <p className="text-2xs text-content-tertiary mt-0.5">PR opened, push, etc.</p>
              </div>
            </button>
            <button
              onClick={() => onChange('webhook', { source: 'generic', event: triggerConfig.event ?? 'generic' })}
              className={cn(
                'relative flex flex-col items-center gap-2.5 rounded-xl border p-4 transition-all duration-200',
                webhookSource === 'generic'
                  ? 'border-accent bg-accent/5 ring-1 ring-accent/20'
                  : 'border-edge hover:border-edge-secondary hover:bg-surface-secondary/50',
              )}
            >
              <Globe className={cn(
                'h-5 w-5',
                webhookSource === 'generic' ? 'text-accent' : 'text-content-tertiary',
              )} />
              <div className="text-center">
                <p className={cn(
                  'text-sm font-medium',
                  webhookSource === 'generic' ? 'text-content-primary' : 'text-content-secondary',
                )}>Generic Webhook</p>
                <p className="text-2xs text-content-tertiary mt-0.5">Stripe, Vercel, any service</p>
              </div>
            </button>
          </div>

          {webhookSource === 'github' && (
            <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="space-y-2">
              <label className="text-xs font-medium text-content-secondary">GitHub Event</label>
              <select
                value={triggerConfig.event ?? ''}
                onChange={(e) => onChange('webhook', { ...triggerConfig, event: e.target.value })}
                className="w-full h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
              >
                <option value="">Select an event...</option>
                {webhookEvents.map((e) => (
                  <option key={e} value={e}>{e}</option>
                ))}
              </select>
            </motion.div>
          )}

          {webhookSource === 'generic' && (
            <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="space-y-3">
              <div className="space-y-2">
                <label className="text-xs font-medium text-content-secondary">Event Name (optional)</label>
                <input
                  type="text"
                  placeholder="e.g. stripe.payment, vercel.deploy"
                  value={triggerConfig.event === 'generic' ? '' : (triggerConfig.event ?? '')}
                  onChange={(e) => onChange('webhook', { ...triggerConfig, event: e.target.value || 'generic' })}
                  className="w-full h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
                />
              </div>
              <div className="rounded-lg bg-surface-secondary/50 border border-edge px-4 py-3">
                <p className="text-xs text-content-tertiary">
                  You&apos;ll get a unique webhook URL after saving this rule. Copy it into your service&apos;s webhook settings to start receiving events.
                </p>
              </div>
            </motion.div>
          )}
        </motion.div>
      )}

      {triggerType === 'poll' && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-3">
          <label className="text-xs font-medium text-content-secondary">Poll Interval</label>
          <div className="flex flex-wrap gap-2">
            {pollIntervals.map((interval) => (
              <button
                key={interval.value}
                onClick={() => onChange('poll', { interval: interval.value })}
                className={cn(
                  'rounded-lg px-4 py-2 text-sm transition-colors',
                  triggerConfig.interval === interval.value
                    ? 'bg-accent/10 text-accent border border-accent/30'
                    : 'bg-surface-tertiary text-content-secondary hover:text-content-primary',
                )}
              >
                {interval.value}
              </button>
            ))}
          </div>
          {triggerConfig.interval && (
            <p className="text-xs text-content-secondary">
              → Checks every {pollIntervals.find((i) => i.value === triggerConfig.interval)?.label ?? triggerConfig.interval}
            </p>
          )}
        </motion.div>
      )}
    </div>
  );
}
