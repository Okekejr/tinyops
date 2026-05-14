'use client';

import { useState, useEffect } from 'react';
import { apiClient } from '@/lib/api-client';
import { formatRelative } from '@/lib/format-time';
import { cn } from '@/lib/utils';
import { Check } from 'lucide-react';
import { StaggerList, StaggerItem } from '@/components/ui/motion';

type Transition = Awaited<ReturnType<typeof apiClient.getHealthTransitions>>[number];

export function HealthTransitionHistory({ provider }: { provider: string }) {
  const [transitions, setTransitions] = useState<Transition[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    setLoading(true);
    setError(false);
    apiClient.getHealthTransitions(provider, 10)
      .then(setTransitions)
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, [provider]);

  useEffect(() => {
    const handler = () => {
      apiClient.getHealthTransitions(provider, 10)
        .then(setTransitions)
        .catch(() => setError(true));
    };
    window.addEventListener('tinyops:integrations-changed', handler);
    return () => window.removeEventListener('tinyops:integrations-changed', handler);
  }, [provider]);

  const retry = () => {
    setLoading(true);
    setError(false);
    apiClient.getHealthTransitions(provider, 10)
      .then(setTransitions)
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  };

  if (loading) {
    return (
      <div className="mt-4 space-y-3">
        <h4 className="text-xs font-medium text-content-primary">Health History</h4>
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-8 rounded bg-surface-secondary animate-pulse" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="mt-4">
        <h4 className="text-xs font-medium text-content-primary mb-2">Health History</h4>
        <div className="text-2xs text-content-tertiary text-center py-3">
          <p>Could not load history.</p>
          <button onClick={retry} className="text-accent hover:text-accent-muted mt-1 transition-colors">
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (transitions.length === 0) {
    return (
      <div className="mt-4">
        <h4 className="text-xs font-medium text-content-primary mb-2">Health History</h4>
        <p className="text-2xs text-content-tertiary text-center py-3">
          No health transitions recorded. Transitions are logged when integration status changes.
        </p>
      </div>
    );
  }

  return (
    <div className="mt-4">
      <h4 className="text-xs font-medium text-content-primary mb-3">Health History</h4>
      <div className="relative pl-4">
        <div className="absolute left-[7px] top-2 bottom-2 w-px bg-edge" />
        <StaggerList className="space-y-3">
          {transitions.map((t) => (
            <StaggerItem key={t.id}>
              <div
                className="relative flex items-center gap-3"
                aria-label={`${t.fromHealthy ? 'Healthy' : 'Unhealthy'} to ${t.toHealthy ? 'Healthy' : 'Unhealthy'}, ${t.trigger} check, ${formatRelative(t.createdAt)}`}
              >
                <span
                  className={cn(
                    'absolute -left-4 w-3 h-3 rounded-full border-2 border-surface-primary',
                    t.toHealthy ? 'bg-success' : 'bg-danger',
                  )}
                />
                <span className="text-xs text-content-primary">
                  {t.fromHealthy ? 'Healthy' : 'Unhealthy'} → {t.toHealthy ? 'Healthy' : 'Unhealthy'}
                </span>
                <span className={cn(
                  'text-2xs px-1.5 py-0.5 rounded',
                  t.trigger === 'manual'
                    ? 'bg-accent/10 text-accent'
                    : 'bg-surface-tertiary text-content-tertiary',
                )}>
                  {t.trigger}
                </span>
                <span className="text-2xs text-content-tertiary ml-auto">
                  {formatRelative(t.createdAt)}
                </span>
                {t.notificationSent && (
                  <Check className="w-3 h-3 text-success shrink-0" />
                )}
              </div>
            </StaggerItem>
          ))}
        </StaggerList>
      </div>
      <p className="text-2xs text-content-quaternary mt-2 pl-4">✓ = notification sent</p>
    </div>
  );
}
