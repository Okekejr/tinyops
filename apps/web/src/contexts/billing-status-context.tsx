'use client';

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { usePoll } from '@/hooks/use-poll';
import { apiClient } from '@/lib/api-client';

type BillingStatus = Awaited<ReturnType<typeof apiClient.getBillingStatus>>;

interface BillingStatusContextValue {
  billingStatus: BillingStatus | null;
  loading: boolean;
  refresh: () => Promise<void>;
  isStale: boolean;
}

const BillingStatusContext = createContext<BillingStatusContextValue>({
  billingStatus: null,
  loading: true,
  refresh: async () => {},
  isStale: false,
});

export function BillingStatusProvider({ children }: { children: React.ReactNode }) {
  const [pollInterval, setPollInterval] = useState(300_000);

  const { data, loading, refresh, isStale } = usePoll(
    () => apiClient.getBillingStatus(),
    pollInterval,
  );

  const paymentStatus = data?.paymentStatus;
  useEffect(() => {
    if (paymentStatus) {
      const nextInterval = paymentStatus !== 'active' ? 60_000 : 300_000;
      setPollInterval((prev) => prev !== nextInterval ? nextInterval : prev);
    }
  }, [paymentStatus]);

  const restoredShown = useRef(false);
  useEffect(() => {
    if (data?.rulesRestored && data.rulesRestored.restoredCount > 0 && !restoredShown.current) {
      restoredShown.current = true;
      const { restoredCount, byMode } = data.rulesRestored;
      const breakdown = Object.entries(byMode).map(([mode, count]) => `${count} → ${mode}`).join(', ');
      toast.success(`${restoredCount} rules restored`, {
        description: breakdown,
        action: { label: 'View rules', onClick: () => window.location.assign('/rules') },
        duration: 8000,
      });
    }
  }, [data?.rulesRestored]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refresh();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [refresh]);

  return (
    <BillingStatusContext.Provider value={{ billingStatus: data, loading, refresh, isStale }}>
      {children}
    </BillingStatusContext.Provider>
  );
}

export function OptionalBillingProvider({ children }: { children: React.ReactNode }) {
  const [billingStatus, setBillingStatus] = useState<BillingStatus | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiClient.getBillingStatus()
      .then(setBillingStatus)
      .catch(() => setBillingStatus(null))
      .finally(() => setLoading(false));
  }, []);

  return (
    <BillingStatusContext.Provider value={{ billingStatus, loading, refresh: async () => {}, isStale: false }}>
      {children}
    </BillingStatusContext.Provider>
  );
}

export function useBillingStatus() {
  return useContext(BillingStatusContext);
}
