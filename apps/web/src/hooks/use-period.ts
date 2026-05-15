'use client';

import { useState, useEffect, useCallback } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { safeLocalStorage } from '@/lib/safe-storage';
import { notifyStorageDegradation } from '@/hooks/use-storage-degradation-notice';
import type { Period } from '@/components/dashboard/period-toggle';

const STORAGE_KEY = 'tinyops-period';
const DEFAULT_PERIOD: Period = '7d';
const VALID_PERIODS: readonly Period[] = ['24h', '7d', '30d'] as const;

function isValidPeriod(v: string | null): v is Period {
  return v !== null && VALID_PERIODS.includes(v as Period);
}

export function usePeriod() {
  const searchParams = useSearchParams();
  const router = useRouter();

  const [period, setPeriodState] = useState<Period>(DEFAULT_PERIOD);
  const [isHydrated, setIsHydrated] = useState(false);

  useEffect(() => {
    const urlPeriod = searchParams.get('period');
    if (isValidPeriod(urlPeriod)) {
      setPeriodState(urlPeriod);
    } else {
      const stored = safeLocalStorage.getItem(STORAGE_KEY);
      if (isValidPeriod(stored)) {
        setPeriodState(stored);
        const params = new URLSearchParams(window.location.search);
        params.set('period', stored);
        router.replace(`?${params}`, { scroll: false });
      }
    }
    setIsHydrated(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && isValidPeriod(e.newValue)) {
        setPeriodState(e.newValue);
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const setPeriod = useCallback((p: Period) => {
    setPeriodState(p);
    safeLocalStorage.setItem(STORAGE_KEY, p);
    notifyStorageDegradation();
    const params = new URLSearchParams(window.location.search);
    params.set('period', p);
    router.replace(`?${params}`, { scroll: false });
  }, [router]);

  return { period, setPeriod, isHydrated };
}
