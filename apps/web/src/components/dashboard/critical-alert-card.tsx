'use client';

import { ShieldAlert } from 'lucide-react';
import type { CriticalAlert } from '@tinyops/shared';

interface CriticalAlertCardProps {
  alert: CriticalAlert;
  onDismiss: (alertId: string) => void;
}

export function CriticalAlertCard({ alert, onDismiss }: CriticalAlertCardProps) {
  return (
    <div
      className="rounded-xl border border-danger/40 bg-danger/[0.04] p-5 relative"
      role="alert"
      aria-live="assertive"
    >
      <div className="absolute top-3 right-3">
        <span className="bg-danger/10 text-danger text-2xs font-medium uppercase tracking-wider px-2 py-0.5 rounded-full">
          Critical
        </span>
      </div>

      <div className="flex gap-3">
        <ShieldAlert className="h-6 w-6 text-danger shrink-0" />
        <div className="flex-1 min-w-0">
          <h4 className="text-sm font-semibold text-content-primary">{alert.title}</h4>
          <p className="text-xs text-content-secondary mt-1 line-clamp-3">
            {alert.description}
          </p>
          {alert.affectedItems.length > 0 && (
            <p className="text-2xs font-mono text-content-tertiary mt-2">
              {alert.affectedItems.join(', ')}
            </p>
          )}
          <div className="flex items-center gap-3 mt-3">
            <button
              onClick={() => onDismiss(alert.id)}
              className="text-xs text-content-secondary hover:text-content-primary transition-colors"
            >
              Dismiss
            </button>
            <a
              href="/policies?filter=attention"
              className="text-xs text-accent hover:text-accent-hover transition-colors"
            >
              View affected
            </a>
          </div>
        </div>
      </div>

      <span className="absolute bottom-3 right-3 text-2xs text-content-tertiary">
        {new Date(alert.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
      </span>
    </div>
  );
}
