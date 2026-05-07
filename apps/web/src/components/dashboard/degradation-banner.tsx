'use client';

import { useState, useCallback } from 'react';
import { useOperationsHealth } from '@/contexts/operations-health-context';
import { AlertTriangle, X } from 'lucide-react';
import { OperationsHealthPanel } from './operations-health-panel';

export function DegradationBanner() {
  const { data } = useOperationsHealth();
  const [dismissed, setDismissed] = useState(() => {
    if (typeof window === 'undefined') return false;
    return sessionStorage.getItem('ops-banner-dismissed') === 'true';
  });
  const [panelOpen, setPanelOpen] = useState(false);

  const handleDismiss = useCallback(() => {
    setDismissed(true);
    sessionStorage.setItem('ops-banner-dismissed', 'true');
  }, []);

  if (!data || data.status !== 'critical' || dismissed) return null;

  return (
    <>
      <div
        role="alert"
        aria-live="assertive"
        className="flex items-center gap-3 px-4 py-2.5 bg-status-danger/[0.06] border-b border-status-danger/20"
      >
        <AlertTriangle className="h-4 w-4 text-status-danger shrink-0" />
        <button
          onClick={() => setPanelOpen(true)}
          className="text-xs text-content-primary flex-1 text-left hover:underline"
        >
          Some operations are failing. View details
        </button>
        <button
          onClick={handleDismiss}
          className="p-1 rounded hover:bg-interactive-hover transition-colors"
          aria-label="Dismiss banner"
        >
          <X className="h-3.5 w-3.5 text-content-tertiary" />
        </button>
      </div>
      {panelOpen && <OperationsHealthPanel onClose={() => setPanelOpen(false)} />}
    </>
  );
}
