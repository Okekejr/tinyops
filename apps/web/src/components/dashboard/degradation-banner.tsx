'use client';

import { useState, useCallback, useEffect } from 'react';
import { useOperationsHealth } from '@/contexts/operations-health-context';
import { AlertTriangle, X } from 'lucide-react';
import { OperationsHealthPanel } from './operations-health-panel';

export function DegradationBanner() {
  const { data } = useOperationsHealth();
  const workerAlive = data?.worker?.alive ?? true;
  const isCritical = data?.status === 'critical';

  const dismissKey = `ops-banner-dismissed-${data?.worker?.lastBeatAt ?? 'none'}`;
  const [dismissed, setDismissed] = useState(() => {
    if (typeof window === 'undefined') return false;
    return sessionStorage.getItem(dismissKey) === 'true';
  });
  const [panelOpen, setPanelOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setDismissed(sessionStorage.getItem(dismissKey) === 'true');
  }, [dismissKey]);

  const handleDismiss = useCallback(() => {
    setDismissed(true);
    sessionStorage.setItem(dismissKey, 'true');
  }, [dismissKey]);

  const shouldShow = isCritical || !workerAlive;
  if (!data || !shouldShow || dismissed) return null;

  const message = !workerAlive
    ? 'Scheduled rules are temporarily paused. Our background processor is restarting. This usually resolves within 2 minutes.'
    : 'Some operations are experiencing issues. View details';

  return (
    <>
      <div
        role={isCritical ? 'alert' : 'status'}
        aria-live={isCritical ? 'assertive' : 'polite'}
        className="flex items-center gap-3 px-4 py-2.5 bg-status-danger/[0.06] border-b border-status-danger/20"
      >
        <AlertTriangle className="h-4 w-4 text-status-danger shrink-0" />
        <button
          onClick={() => setPanelOpen(true)}
          className="text-xs text-content-primary flex-1 text-left hover:underline"
        >
          {message}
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
