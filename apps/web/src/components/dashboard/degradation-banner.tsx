'use client';

import { useState, useCallback, useEffect } from 'react';
import { useOperationsHealth } from '@/contexts/operations-health-context';
import { useSession } from 'next-auth/react';
import { AlertTriangle, X } from 'lucide-react';
import { OperationsHealthPanel } from './operations-health-panel';

interface DegradationSource {
  type: 'worker-down' | 'scheduler-disconnected';
  dismissible: boolean;
  active: boolean;
  message: { admin: string; member: string };
}

export function DegradationBanner() {
  const { data } = useOperationsHealth();
  const { data: session } = useSession();
  const role = (session as { user?: { orgRole?: string } })?.user?.orgRole;
  const isAdminOrOwner = role === 'admin' || role === 'owner';

  const workerAlive = data?.worker?.alive ?? true;
  const schedulerConnected = data?.schedulerConnected ?? true;
  const isCritical = data?.status === 'critical';

  const sources: DegradationSource[] = [
    {
      type: 'scheduler-disconnected',
      dismissible: false,
      active: !schedulerConnected,
      message: {
        admin: 'Rule scheduling is temporarily unavailable. View system health →',
        member: 'Some scheduled rules may be delayed. This resolves automatically.',
      },
    },
    {
      type: 'worker-down',
      dismissible: true,
      active: !workerAlive,
      message: {
        admin: 'Scheduled rules are temporarily paused. Our background processor is restarting. This usually resolves within 2 minutes.',
        member: 'Scheduled rules are temporarily paused. This usually resolves within 2 minutes.',
      },
    },
  ];

  const workerDismissKey = `ops-banner-dismissed-worker-${data?.worker?.lastBeatAt ?? 'none'}`;
  const [workerDismissed, setWorkerDismissed] = useState(() => {
    if (typeof window === 'undefined') return false;
    return sessionStorage.getItem(workerDismissKey) === 'true';
  });
  const [panelOpen, setPanelOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setWorkerDismissed(sessionStorage.getItem(workerDismissKey) === 'true');
  }, [workerDismissKey]);

  const handleDismiss = useCallback(() => {
    setWorkerDismissed(true);
    sessionStorage.setItem(workerDismissKey, 'true');
  }, [workerDismissKey]);

  const activeSource = sources.find((s) => {
    if (!s.active) return false;
    if (s.type === 'worker-down' && workerDismissed) return false;
    return true;
  });

  const shouldShow = isCritical || !!activeSource;
  if (!data || !shouldShow) return null;

  const message = activeSource
    ? (isAdminOrOwner ? activeSource.message.admin : activeSource.message.member)
    : 'Some operations are experiencing issues. View details';
  const canDismiss = activeSource?.dismissible ?? true;

  return (
    <>
      <div
        role="status"
        aria-live="polite"
        className="flex items-center gap-3 px-4 py-2.5 bg-status-danger/[0.06] border-b border-status-danger/20"
      >
        <AlertTriangle className="h-4 w-4 text-status-danger shrink-0" />
        <button
          onClick={() => setPanelOpen(true)}
          className="text-xs text-content-primary flex-1 text-left hover:underline"
        >
          {message}
        </button>
        {canDismiss && (
          <button
            onClick={handleDismiss}
            className="p-1 rounded hover:bg-interactive-hover transition-colors"
            aria-label="Dismiss banner"
          >
            <X className="h-3.5 w-3.5 text-content-tertiary" />
          </button>
        )}
      </div>
      {panelOpen && <OperationsHealthPanel onClose={() => setPanelOpen(false)} />}
    </>
  );
}
