'use client';

import { useState } from 'react';
import { StatusPulse } from '@/components/ui/status-pulse';
import { useConnectionStatus } from '@/components/providers/connection-status-provider';

interface DegradationHintProps {
  databaseStatus?: 'healthy' | 'degraded' | 'unavailable';
}

export function DegradationHint({ databaseStatus }: DegradationHintProps) {
  const { status: connectionStatus } = useConnectionStatus();
  const [dismissed, setDismissed] = useState(false);

  if (dismissed) return null;
  if (connectionStatus !== 'connected') return null;
  if (databaseStatus !== 'degraded') return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-between gap-2 px-3 py-1.5 text-2xs text-content-tertiary bg-surface-secondary/50 rounded-md"
    >
      <div className="flex items-center gap-1.5">
        <StatusPulse status="warning" size="sm" />
        <span>System is slower than usual</span>
      </div>
      <button
        onClick={() => setDismissed(true)}
        className="text-content-tertiary hover:text-content-secondary transition-colors"
        aria-label="Dismiss"
      >
        ×
      </button>
    </div>
  );
}
