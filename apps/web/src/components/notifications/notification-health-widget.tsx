'use client';

import { useState, useEffect } from 'react';
import { cn } from '@/lib/utils';
import { UptimeBarIncident, type Incident } from '@/components/integrations/uptime-bar';
import { apiClient } from '@/lib/api-client';
import { Skeleton } from '@/components/ui/skeleton';

interface ProcessorHealthResponse {
  processors: Record<string, { status: 'healthy' | 'stale'; lastBeatAt: string | null }>;
  deliveryLogFailures: number;
}

const PROCESSOR_LABELS: Record<string, string> = {
  'email-delivery': 'Email notifications',
  'digest': 'Daily digests',
  'payment-failure-emails': 'Payment alerts',
  'notification-triggers': 'Event triggers',
  'usage-limit': 'Usage alerts',
  'invitation-reminders': 'Invitation reminders',
};

export function NotificationHealthWidget() {
  const [health, setHealth] = useState<ProcessorHealthResponse | null>(null);
  const [incidents, setIncidents] = useState<Incident[] | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      apiClient.getProcessorHealth(),
      apiClient.getDeliveryHealthHistory().catch(() => null),
    ])
      .then(([h, history]) => {
        setHealth(h);
        if (history) setIncidents(history);
      })
      .catch(() => void 0)
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return <Skeleton className="h-32 rounded-xl" />;
  }

  const processors = health?.processors ? Object.entries(health.processors) : [];

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary p-4 space-y-3">
      <h3 className="text-sm font-medium text-content-primary">Notification Health</h3>

      {health?.deliveryLogFailures != null && health.deliveryLogFailures > 0 && (
        <div className="rounded-lg bg-warning/5 border border-warning/10 p-3 text-xs text-content-secondary">
          <p className="font-medium text-content-primary">What this means</p>
          <p className="mt-1">
            Some notification delivery records could not be saved. Your notifications are still being sent —
            only the tracking records were affected. This usually resolves automatically.
          </p>
        </div>
      )}

      {processors.length === 0 ? (
        <p className="text-xs text-content-tertiary">No processor data available</p>
      ) : (
        <div className="space-y-2">
          {processors.map(([name, p]) => (
            <div key={name} className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className={cn(
                  "w-2 h-2 rounded-full",
                  p.status === 'healthy' ? "bg-emerald-400" : "bg-amber-400"
                )} />
                <span className="text-xs text-content-secondary">
                  {PROCESSOR_LABELS[name] ?? name.replace(/-/g, ' ')}
                </span>
              </div>
              <span className={cn(
                "text-xs",
                p.status === 'healthy' ? "text-content-tertiary" : "text-amber-400"
              )}>
                {p.status === 'healthy' ? 'Operational' : 'Delayed'}
              </span>
            </div>
          ))}
        </div>
      )}

      {incidents && incidents.length > 0 && (
        <div className="pt-2 border-t border-edge">
          <span className="text-2xs text-content-tertiary">30-day delivery history</span>
          <div className="mt-1.5">
            <UptimeBarIncident incidents={incidents} />
          </div>
        </div>
      )}
    </div>
  );
}
