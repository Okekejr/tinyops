'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { usePoll } from '@/hooks/use-poll';
import { apiClient } from '@/lib/api-client';
import { useSession } from 'next-auth/react';
import type { OperationsHealthSummary } from '@tinyops/shared';

interface OperationsHealthState {
  data: OperationsHealthSummary | null;
  loading: boolean;
  error: unknown | null;
  refresh: () => Promise<void>;
}

const OperationsHealthContext = createContext<OperationsHealthState | null>(null);

export function OperationsHealthProvider({ children }: { children: ReactNode }) {
  const { data: session } = useSession();
  const role = (session as { user?: { orgRole?: string } })?.user?.orgRole;
  const isAdminOrOwner = role === 'admin' || role === 'owner';
  const { data, loading, error, refresh } = usePoll<OperationsHealthSummary>(
    () => apiClient.getOperationsHealthSummary(),
    60_000,
    isAdminOrOwner,
  );

  return (
    <OperationsHealthContext.Provider value={{ data, loading, error, refresh }}>
      {children}
    </OperationsHealthContext.Provider>
  );
}

export function useOperationsHealth() {
  const ctx = useContext(OperationsHealthContext);
  if (!ctx) throw new Error('useOperationsHealth must be inside OperationsHealthProvider');
  return ctx;
}
