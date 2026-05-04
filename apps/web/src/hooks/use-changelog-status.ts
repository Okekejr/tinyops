'use client';

import { useState, useCallback, useEffect } from 'react';

const SEEN_KEY = 'tinyops:changelog-last-seen';

export function useChangelogStatus(latestEntryDate: string | null) {
  const [hasUnread, setHasUnread] = useState(false);

  useEffect(() => {
    if (!latestEntryDate) {
      setHasUnread(false);
      return;
    }
    const lastSeen = localStorage.getItem(SEEN_KEY);
    setHasUnread(!lastSeen || latestEntryDate > lastSeen);
  }, [latestEntryDate]);

  const markAsSeen = useCallback(() => {
    localStorage.setItem(SEEN_KEY, new Date().toISOString());
    setHasUnread(false);
  }, []);

  return { hasUnread, markAsSeen };
}
