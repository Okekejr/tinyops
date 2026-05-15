'use client';

import { useState, useCallback, useEffect } from 'react';
import { safeLocalStorage } from '@/lib/safe-storage';
import { notifyStorageDegradation } from '@/hooks/use-storage-degradation-notice';

const SEEN_KEY = 'tinyops:changelog-last-seen';

export function useChangelogStatus(latestEntryDate: string | null) {
  const [hasUnread, setHasUnread] = useState(false);

  useEffect(() => {
    if (!latestEntryDate) {
      setHasUnread(false);
      return;
    }
    const lastSeen = safeLocalStorage.getItem(SEEN_KEY);
    setHasUnread(!lastSeen || latestEntryDate > lastSeen);
  }, [latestEntryDate]);

  const markAsSeen = useCallback(() => {
    safeLocalStorage.setItem(SEEN_KEY, new Date().toISOString());
    notifyStorageDegradation();
    setHasUnread(false);
  }, []);

  return { hasUnread, markAsSeen };
}
