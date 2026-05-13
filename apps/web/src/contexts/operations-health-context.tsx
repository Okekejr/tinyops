'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { usePoll } from '@/hooks/use-poll';
import { apiClient } from '@/lib/api-client';
import { useSession } from 'next-auth/react';
import type { OperationsHealthSummary, WorkerLiveness } from '@tinyops/shared';

interface OperationsHealthData extends OperationsHealthSummary {
  worker: WorkerLiveness | null;
  schedulerConnected: boolean;
}

interface OperationsHealthState {
  data: OperationsHealthData | null;
  loading: boolean;
  error: unknown | null;
  refresh: () => Promise<void>;
}

const OperationsHealthContext = createContext<OperationsHealthState | null>(null);

export function OperationsHealthProvider({ children }: { children: ReactNode }) {
  const { data: session } = useSession();
  const role = (session as { user?: { orgRole?: string } })?.user?.orgRole;
  const isAdminOrOwner = role === 'admin' || role === 'owner';
  const { data: summary, loading: summaryLoading, error: summaryError, refresh: refreshSummary } = usePoll<OperationsHealthSummary>(
    () => apiClient.getOperationsHealthSummary(),
    60_000,
    isAdminOrOwner,
  );

  const { data: opsHealth } = usePoll(
    () => apiClient.getOpsHealth(),
    60_000,
    isAdminOrOwner,
  );

  const combined: OperationsHealthData | null = summary
    ? { ...summary, worker: opsHealth?.worker ?? null, schedulerConnected: opsHealth?.schedulerConnected ?? true }
    : null;

  return (
    <OperationsHealthContext.Provider value={{ data: combined, loading: summaryLoading, error: summaryError, refresh: refreshSummary }}>
      {children}
    </OperationsHealthContext.Provider>
  );
}

export function useOperationsHealth() {
  const ctx = useContext(OperationsHealthContext);
  if (!ctx) throw new Error('useOperationsHealth must be inside OperationsHealthProvider');
  return ctx;
}
