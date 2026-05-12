'use client';

import { useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, RefreshCw } from 'lucide-react';
import { usePoll } from '@/hooks/use-poll';
import { apiClient } from '@/lib/api-client';
import { StatusPulse } from '@/components/ui/status-pulse';
import type { SystemHealthDetailResponse, ServiceHealthEntry, HealthEvent } from '@tinyops/shared';

interface SystemHealthPanelProps {
  open: boolean;
  onClose: () => void;
}

function serviceStatusToPulse(status: ServiceHealthEntry['status']): 'active' | 'warning' | 'critical' {
  switch (status) {
    case 'healthy': return 'active';
    case 'degraded': return 'warning';
    case 'critical': return 'critical';
  }
}

function StabilitySparkline({ events }: { events: HealthEvent[] }) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i));
    d.setHours(0, 0, 0, 0);
    return d;
  });

  const dayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const bars = days.map((dayStart) => {
    const dayEnd = new Date(dayStart.getTime() + 86_400_000);
    const dayEvents = events.filter((e) => {
      const ts = new Date(e.timestamp).getTime();
      return ts >= dayStart.getTime() && ts < dayEnd.getTime();
    });
    const hasRecovered = dayEvents.some((e) => e.type === 'recovered');
    const hasError = dayEvents.some((e) => e.type === 'error' || e.type === 'degraded');
    const label = dayLabels[dayStart.getDay()];
    if (hasError && !hasRecovered) return { color: '#ef4444', label: `${label}: incident (unresolved)` };
    if (hasRecovered) return { color: '#f59e0b', label: `${label}: ${dayEvents.length} event${dayEvents.length > 1 ? 's' : ''} (recovered)` };
    return { color: '#10b981', label: `${label}: all clear` };
  });

  const allGreen = bars.every((b) => b.color === '#10b981');
  const incidentCount = bars.filter((b) => b.color !== '#10b981').length;
  const ariaLabel = allGreen
    ? 'Everything running smoothly this week'
    : `${incidentCount} incident${incidentCount !== 1 ? 's' : ''} in the last 7 days`;

  return (
    <div aria-label={ariaLabel}>
      <svg width="100%" height="12" viewBox="0 0 98 12" aria-hidden="true" className="motion-safe:animate-none">
        {bars.map((bar, i) => (
          <rect key={i} x={i * 14} y={0} width={10} height={12} rx={2} fill={bar.color}>
            <title>{bar.label}</title>
          </rect>
        ))}
      </svg>
    </div>
  );
}

export function SystemHealthPanel({ open, onClose }: SystemHealthPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  const { data, refresh, loading } = usePoll<SystemHealthDetailResponse>(
    () => apiClient.getSystemHealthDetail(),
    60_000,
    open,
  );

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, onClose]);

  useEffect(() => {
    if (open && panelRef.current) {
      panelRef.current.focus();
    }
  }, [open]);

  const overallColor = data?.overall === 'critical' ? 'bg-red-500'
    : data?.overall === 'degraded' ? 'bg-amber-500'
    : 'bg-emerald-500';

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            className="fixed inset-0 bg-black/10 z-40"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.div
            ref={panelRef}
            className="fixed right-0 top-0 bottom-0 w-[440px] max-w-[90vw] bg-surface-primary border-l border-edge z-50 overflow-y-auto"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.3, ease: 'easeInOut' }}
            tabIndex={-1}
            role="dialog"
            aria-label="System Health"
          >
            <div className="p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-semibold text-content-primary">System Health</h2>
                <div className="flex items-center gap-2">
                  <button
                    onClick={refresh}
                    className="p-1.5 rounded hover:bg-surface-secondary transition-colors"
                    aria-label="Refresh"
                    disabled={loading}
                  >
                    <RefreshCw className={`h-3.5 w-3.5 text-content-tertiary ${loading ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    onClick={onClose}
                    className="p-1.5 rounded hover:bg-surface-secondary transition-colors"
                    aria-label="Close"
                  >
                    <X className="h-3.5 w-3.5 text-content-tertiary" />
                  </button>
                </div>
              </div>

              <div className={`h-1 rounded-full ${overallColor} mb-5 transition-colors`} />

              {data?.services && (
                <div className="space-y-3">
                  <h3 className="text-2xs font-medium text-content-tertiary uppercase tracking-wider">Services</h3>
                  {data.services.map((service) => (
                    <div key={service.name} className="flex items-center justify-between py-1.5">
                      <div className="flex items-center gap-2">
                        <StatusPulse status={serviceStatusToPulse(service.status)} size="sm" />
                        <span className="text-xs text-content-primary">{service.name}</span>
                      </div>
                      <span className="text-xs text-content-tertiary font-mono">
                        {service.metric ?? service.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {data?.services && data.services.some(s => s.detail) && (
                <div className="mt-4 space-y-2">
                  <h3 className="text-2xs font-medium text-content-tertiary uppercase tracking-wider">Details</h3>
                  {data.services.filter(s => s.detail).map((service) => (
                    <div key={service.name} className="text-2xs text-content-secondary">
                      {service.name}: {service.detail}
                    </div>
                  ))}
                </div>
              )}

              {data?.recentEvents && (
                <div className="mt-5 space-y-2">
                  <h3 className="text-2xs font-medium text-content-tertiary uppercase tracking-wider">7-day stability</h3>
                  <StabilitySparkline events={data.recentEvents} />
                </div>
              )}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
