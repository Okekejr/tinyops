'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatRelativeTime } from '@/lib/format-relative-time';

interface Incident {
  provider: string;
  fromHealthy: boolean;
  toHealthy: boolean;
  createdAt: string;
  trigger: string;
}

interface IncidentTimelineProps {
  incidents: Incident[];
}

export function IncidentTimeline({ incidents }: IncidentTimelineProps) {
  const [expanded, setExpanded] = useState<Set<number>>(new Set());

  const toggle = (index: number) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const displayIncidents = incidents.slice(0, 10);

  if (displayIncidents.length === 0) {
    return (
      <div className="py-6 text-center">
        <p className="text-xs text-content-secondary">No disruptions recorded</p>
        <p className="text-2xs text-content-tertiary mt-1">
          All integrations have been operating normally during this period.
        </p>
      </div>
    );
  }

  return (
    <div className="relative pl-4" role="list">
      <div className="absolute left-[7px] top-2 bottom-2 w-px bg-edge" />
      {displayIncidents.map((incident, i) => {
        const isExpanded = expanded.has(i);
        const isRecovery = incident.toHealthy;
        const providerName = incident.provider.charAt(0).toUpperCase() + incident.provider.slice(1);

        // displayIncidents is sorted newest-first (desc). j > i = earlier in time.
        const pairedEvent = isRecovery
          ? displayIncidents.find((other, j) =>
              j > i && !other.toHealthy && other.provider === incident.provider
            )
          : displayIncidents.find((other, j) =>
              j < i && other.toHealthy && other.provider === incident.provider
            );

        const duration = pairedEvent
          ? Math.abs(new Date(incident.createdAt).getTime() - new Date(pairedEvent.createdAt).getTime())
          : null;

        return (
          <div key={i} className="relative pb-4 last:pb-0" role="listitem">
            <div className={cn(
              'absolute left-[-9px] top-1.5 h-3 w-3 rounded-full border-2 border-surface-primary',
              isRecovery ? 'bg-success' : 'bg-danger',
              !isRecovery && 'animate-pulse',
            )} />
            <button
              onClick={() => toggle(i)}
              className="flex items-center gap-2 w-full text-left group hover:bg-surface-tertiary/50 rounded-md px-2 py-1 -ml-1 transition-colors"
              aria-expanded={isExpanded}
            >
              <ChevronRight className={cn(
                'h-3 w-3 text-content-tertiary transition-transform',
                isExpanded && 'rotate-90',
              )} />
              <span className="text-xs text-content-primary flex-1">
                {providerName} {isRecovery ? 'recovered' : 'went unhealthy'}
              </span>
              <span className="text-2xs text-content-tertiary flex flex-wrap items-center gap-1.5">
                <span>{formatRelativeTime(incident.createdAt)}</span>
                {duration && !isRecovery && (
                  <span className="px-1 py-0.5 rounded bg-surface-tertiary text-content-tertiary text-[10px] whitespace-nowrap">
                    {duration < 3600000
                      ? `${Math.round(duration / 60000)}m`
                      : `${Math.round(duration / 3600000)}h ${Math.round((duration % 3600000) / 60000)}m`
                    }
                  </span>
                )}
              </span>
            </button>
            <AnimatePresence>
              {isExpanded && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="overflow-hidden"
                >
                  <div className="pl-7 pr-2 py-2 text-2xs text-content-tertiary space-y-1">
                    <p>Trigger: {incident.trigger}</p>
                    <p>Provider: {providerName}</p>
                    <p>Transition: {incident.fromHealthy ? 'Healthy' : 'Unhealthy'} → {incident.toHealthy ? 'Healthy' : 'Unhealthy'}</p>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        );
      })}
    </div>
  );
}
