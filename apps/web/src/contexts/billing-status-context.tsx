'use client';

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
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

  const router = useRouter();
  const pathname = usePathname();

  const restoredShown = useRef(false);
  useEffect(() => {
    if (data?.rulesRestored && data.rulesRestored.restoredCount > 0 && !restoredShown.current) {
      restoredShown.current = true;
      const { restoredCount, byMode } = data.rulesRestored;
      const breakdown = Object.entries(byMode).map(([mode, count]) => `${count} → ${mode}`).join(', ');
      toast.success(`${restoredCount} rules restored`, {
        description: breakdown,
        action: { label: 'View rules', onClick: () => router.push('/rules') },
        duration: 8000,
      });
    }
  }, [data?.rulesRestored, router]);

  const failureShown = useRef(false);
  useEffect(() => {
    if (data?.rulesRestorationFailedAt && data.paymentStatus === 'active' && !failureShown.current) {
      failureShown.current = true;
      toast.warning('Some rules could not be restored after your upgrade', {
        description: 'Your plan is active but previously disabled rules may still be inactive.',
        action: {
          label: 'Restore now',
          onClick: () => {
            if (pathname?.includes('/settings')) {
              document.getElementById('rule-restoration-card')?.scrollIntoView({ behavior: 'smooth' });
            } else {
              router.push('/settings?tab=billing');
            }
          },
        },
        duration: 12000,
      });
    }
    if (!data?.rulesRestorationFailedAt) {
      failureShown.current = false;
    }
  }, [data?.rulesRestorationFailedAt, data?.paymentStatus, pathname, router]);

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
