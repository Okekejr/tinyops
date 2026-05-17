'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

export function useTabSync<T extends string>(
  defaultTab: T,
  allowedTabs: readonly T[],
  redirects?: Record<string, string>,
): [T, (tab: T) => void] {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawTab = searchParams.get('tab');

  const resolveTab = useCallback((): T => {
    if (!rawTab) return defaultTab;
    if (redirects?.[rawTab]) return defaultTab;
    if (allowedTabs.includes(rawTab as T)) return rawTab as T;
    return defaultTab;
  }, [rawTab, defaultTab, allowedTabs, redirects]);

  const [activeTab, setActiveTabState] = useState<T>(resolveTab);

  useEffect(() => {
    if (rawTab && redirects?.[rawTab]) {
      router.replace(redirects[rawTab]);
      return;
    }
    setActiveTabState(resolveTab());
  }, [rawTab, resolveTab, redirects, router]);

  const setActiveTab = useCallback(
    (tab: T) => {
      setActiveTabState(tab);
      const params = new URLSearchParams(searchParams.toString());
      if (tab === defaultTab) {
        params.delete('tab');
      } else {
        params.set('tab', tab);
      }
      const qs = params.toString();
      const target = qs ? `?${qs}` : window.location.pathname;
      window.history.replaceState(null, '', target);
    },
    [defaultTab, searchParams],
  );

  return [activeTab, setActiveTab];
}
