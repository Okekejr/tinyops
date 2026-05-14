'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { usePoll } from '@/hooks/use-poll';
import { apiClient } from '@/lib/api-client';
import type { SystemHealthResponse } from '@tinyops/shared';

type SystemHealthState = ReturnType<typeof usePoll<SystemHealthResponse>>;

const SystemHealthContext = createContext<SystemHealthState | null>(null);

export function SystemHealthProvider({ children }: { children: ReactNode }) {
  const health = usePoll<SystemHealthResponse>(
    () => apiClient.getSystemHealth(),
    30_000,
  );
  return (
    <SystemHealthContext.Provider value={health}>
      {children}
    </SystemHealthContext.Provider>
  );
}

export function useSystemHealth(): SystemHealthState {
  const ctx = useContext(SystemHealthContext);
  if (!ctx) throw new Error('useSystemHealth must be used within SystemHealthProvider');
  return ctx;
}
