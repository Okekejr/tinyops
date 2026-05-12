'use client';

import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';

interface Incident {
  provider: string;
  fromHealthy: boolean;
  toHealthy: boolean;
  createdAt: string;
  trigger: string;
}

interface UptimeBarProps {
  incidents: Incident[];
}

function getDayStatus(date: Date, incidents: Incident[]): 'healthy' | 'partial' | 'down' | 'no-data' {
  const dayStart = new Date(date);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);

  const dayIncidents = incidents.filter((i) => {
    const t = new Date(i.createdAt).getTime();
    return t >= dayStart.getTime() && t < dayEnd.getTime();
  });

  if (dayIncidents.length === 0) return 'healthy';

  const unhealthyTransitions = dayIncidents.filter(i => !i.toHealthy);
  if (unhealthyTransitions.length === 0) return 'healthy';

  const recoveries = dayIncidents.filter(i => i.toHealthy);
  if (recoveries.length > 0) return 'partial';
  return 'down';
}

const STATUS_COLORS = {
  healthy: 'bg-success',
  partial: 'bg-warning',
  down: 'bg-danger',
  'no-data': 'bg-surface-tertiary',
};

export function UptimeBar({ incidents }: UptimeBarProps) {
  const days: Array<{ date: Date; status: string }> = [];
  for (let i = 29; i >= 0; i--) {
    const date = new Date();
    date.setDate(date.getDate() - i);
    days.push({ date, status: getDayStatus(date, incidents) });
  }

  const prefersReducedMotion = typeof window !== 'undefined'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  return (
    <div className="flex gap-[2px] items-end overflow-x-auto sm:overflow-visible" role="img" aria-label="30-day uptime history">
      {days.map((day, i) => {
        const dateLabel = day.date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        const statusLabel = day.status === 'healthy' ? '100% uptime'
          : day.status === 'partial' ? 'Partial downtime'
          : day.status === 'down' ? 'Downtime'
          : 'No data';

        return (
          <motion.div
            key={i}
            className={cn('min-w-[8px] sm:w-full h-5 rounded-sm', STATUS_COLORS[day.status as keyof typeof STATUS_COLORS])}
            initial={prefersReducedMotion ? false : { scaleY: 0 }}
            animate={{ scaleY: 1 }}
            transition={prefersReducedMotion ? undefined : { delay: i * 0.02, duration: 0.3 }}
            style={{ transformOrigin: 'bottom' }}
            aria-label={`${dateLabel}: ${statusLabel}`}
            title={`${dateLabel}: ${statusLabel}`}
          />
        );
      })}
    </div>
  );
}
