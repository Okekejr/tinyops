'use client';

import { useState } from 'react';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

interface TransitionHintProps {
  storageKey: string;
  previousTerm: string;
}

function readTimestamp(key: string): number | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return typeof parsed.firstSeen === 'number' ? parsed.firstSeen : null;
  } catch {
    return null;
  }
}

function writeTimestamp(key: string): void {
  try {
    localStorage.setItem(key, JSON.stringify({ firstSeen: Date.now() }));
  } catch {
    // Silently handle QuotaExceededError or missing localStorage
  }
}

export function TransitionHint({ storageKey, previousTerm }: TransitionHintProps) {
  const [visible] = useState(() => {
    try {
      const firstSeen = readTimestamp(storageKey);
      if (firstSeen === null) {
        writeTimestamp(storageKey);
        return true;
      }
      return Date.now() - firstSeen < THIRTY_DAYS_MS;
    } catch {
      return true;
    }
  });

  if (!visible) return null;

  return (
    <span className="text-2xs text-content-tertiary">
      (previously: {previousTerm})
    </span>
  );
}
