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
  const [restorationActive, setRestorationActive] = useState(false);

  const { data, loading, refresh, isStale } = usePoll(
    () => apiClient.getBillingStatus(),
    pollInterval,
  );

  const paymentStatus = data?.paymentStatus;
  useEffect(() => {
    if (paymentStatus) {
      let nextInterval = 300_000;
      if (paymentStatus !== 'active') nextInterval = 60_000;
      else if (restorationActive) nextInterval = 10_000;
      setPollInterval((prev) => prev !== nextInterval ? nextInterval : prev);
    }
  }, [paymentStatus, restorationActive]);

  useEffect(() => {
    if (data?.rulesRestored && data.rulesRestored.restoredCount > 0) {
      setRestorationActive(true);
      const timer = setTimeout(() => setRestorationActive(false), 120_000);
      return () => clearTimeout(timer);
    }
    if (restorationActive && !data?.rulesRestored) {
      setRestorationActive(false);
    }
  }, [data?.rulesRestored, restorationActive]);

  const router = useRouter();
  const pathname = usePathname();

  const restoredShown = useRef(false);
  useEffect(() => {
    if (data?.rulesRestored && data.rulesRestored.restoredCount > 0 && !restoredShown.current) {
      restoredShown.current = true;
      const { restoredCount, byMode, schedulerFailures = [] } = data.rulesRestored;
      const breakdown = Object.entries(byMode).map(([mode, count]) => `${count} → ${mode}`).join(', ');
      const failureCount = schedulerFailures.length;

      if (failureCount > 0 && failureCount === restoredCount) {
        toast.error(`Rules restored but couldn't activate`, {
          description: 'Your rules (paused during plan change) are restored but our activation service is temporarily unavailable. They will retry automatically — we\'ll notify you when they\'re running.',
          action: { label: 'View rules', onClick: () => router.push('/rules') },
          duration: 15000,
        });
      } else if (failureCount > 0) {
        toast.warning(`${restoredCount} rules restored — ${failureCount} still activating`, {
          description: `Rules paused during plan change are restored. ${breakdown}. ${failureCount} will retry automatically within a few minutes.`,
          action: { label: 'View rules', onClick: () => router.push('/rules') },
          duration: 10000,
        });
      } else {
        toast.success(`${restoredCount} rules restored and running`, {
          description: `Rules paused during your plan change are now active again. ${breakdown}`,
          action: { label: 'View rules', onClick: () => router.push('/rules') },
          duration: 8000,
        });
      }
    }
  }, [data?.rulesRestored, router]);

  const proofOfLifeShown = useRef(false);
  useEffect(() => {
    if (restorationActive && data?.firstExecutionSinceRestore && !proofOfLifeShown.current) {
      proofOfLifeShown.current = true;
      setRestorationActive(false);
      toast.success('Your rules are back in action', {
        description: `"${data.firstExecutionSinceRestore.ruleName}" just ran. Everything is working.`,
        duration: 6000,
      });
    }
  }, [restorationActive, data?.firstExecutionSinceRestore]);

  const fallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (restorationActive && !proofOfLifeShown.current && !fallbackTimerRef.current) {
      fallbackTimerRef.current = setTimeout(() => {
        fallbackTimerRef.current = null;
        if (!proofOfLifeShown.current) {
          toast.info('Rules activated successfully', {
            description: 'Your rules are scheduled and will fire at their next interval. Check the Rules page to see upcoming run times.',
            action: { label: 'View rules', onClick: () => router.push('/rules') },
            duration: 6000,
          });
        }
      }, 120_000);
    }
    if (!restorationActive && fallbackTimerRef.current) {
      clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
  }, [restorationActive, router]);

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
