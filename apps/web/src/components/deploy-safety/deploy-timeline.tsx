'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';
import { formatRelativeTime } from '@/lib/format-relative-time';
import { CheckCircle2, XCircle, AlertTriangle, ChevronDown } from 'lucide-react';

export interface DeployEvent {
  id: string;
  ruleId: string;
  ruleName: string;
  status: 'success' | 'failure' | 'warning';
  triggeredAt: string;
  detail: string;
  riskLevel?: 'low' | 'medium' | 'high';
  riskReason?: string;
}

interface DeployTimelineProps {
  events: DeployEvent[];
  loading?: boolean;
  emptyMessage?: string;
}

const statusConfig = {
  success: { icon: CheckCircle2, color: 'text-success', dot: 'bg-success' },
  failure: { icon: XCircle, color: 'text-danger', dot: 'bg-danger' },
  warning: { icon: AlertTriangle, color: 'text-warning', dot: 'bg-warning' },
} as const;

const riskLabels = {
  low: { text: 'Low risk', class: 'text-success' },
  medium: { text: 'Medium risk', class: 'text-warning' },
  high: { text: 'High risk', class: 'text-danger' },
} as const;

function TimelineItem({ event }: { event: DeployEvent }) {
  const [expanded, setExpanded] = useState(false);
  const config = statusConfig[event.status];
  const Icon = config.icon;

  return (
    <div className="relative pl-6 pb-4 last:pb-0">
      <div className={cn('absolute left-0 top-1 h-3 w-3 rounded-full border-2 border-surface-base', config.dot)} />
      <div className="absolute left-[5px] top-4 bottom-0 w-0.5 bg-edge/30 last:hidden" />

      <button
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        className="w-full text-left group focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface-base rounded-md"
        aria-label={`${event.ruleName}: ${event.status} at ${event.triggeredAt}`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Icon className={cn('h-3.5 w-3.5 shrink-0', config.color)} />
            <span className="text-sm text-content-primary truncate">{event.ruleName}</span>
            {event.riskLevel && (
              <span className={cn('text-2xs font-medium hidden sm:inline', riskLabels[event.riskLevel].class)}>
                {riskLabels[event.riskLevel].text}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <span className="text-2xs text-content-tertiary">
              {formatRelativeTime(event.triggeredAt)}
            </span>
            <ChevronDown className={cn('h-3 w-3 text-content-tertiary transition-transform', expanded && 'rotate-180')} />
          </div>
        </div>
      </button>

      {expanded && (
        <div className="mt-1.5 pl-5 text-xs text-content-secondary space-y-1">
          <p>{event.detail}</p>
          {event.riskLevel && (
            <p className={riskLabels[event.riskLevel].class}>
              {riskLabels[event.riskLevel].text}{event.riskReason ? `: ${event.riskReason}` : ''}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function DeployTimeline({ events, loading, emptyMessage }: DeployTimelineProps) {
  if (loading) {
    return (
      <div className="space-y-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="flex items-center gap-2 animate-pulse">
            <div className="h-3 w-3 rounded-full bg-surface-secondary" />
            <div className="h-3 w-32 rounded bg-surface-secondary" />
          </div>
        ))}
      </div>
    );
  }

  if (events.length === 0) {
    return (
      <p className="text-sm text-content-tertiary py-4 text-center">
        {emptyMessage ?? 'No deploy events yet.'}
      </p>
    );
  }

  return (
    <div className="relative">
      {events.map((event) => (
        <TimelineItem key={event.id} event={event} />
      ))}
    </div>
  );
}
