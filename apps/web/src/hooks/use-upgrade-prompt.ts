'use client';

import { useState, useCallback, useEffect } from 'react';
import { safeLocalStorage, safeSessionStorage } from '@/lib/safe-storage';
import { notifyStorageDegradation } from '@/hooks/use-storage-degradation-notice';

interface UseUpgradePromptOptions {
  resource: string;
  promptType: 'soft' | 'hard';
  cooldownDays?: number;
}

const STORAGE_PREFIX = 'tinyops_upgrade_prompt_';

export function useUpgradePrompt(options: UseUpgradePromptOptions) {
  const { resource, promptType, cooldownDays = promptType === 'soft' ? 7 : 0 } = options;
  const storageKey = `${STORAGE_PREFIX}${resource}_dismissed`;

  const [shouldShow, setShouldShow] = useState(false);

  useEffect(() => {
    if (promptType === 'hard') {
      setShouldShow(true);
      return;
    }

    const sessionKey = `${STORAGE_PREFIX}${resource}_session`;
    const shownThisSession = safeSessionStorage.getItem(sessionKey);
    if (shownThisSession) return;

    const stored = safeLocalStorage.getItem(storageKey);
    if (!stored) {
      setShouldShow(true);
      return;
    }

    const dismissedAt = parseInt(stored, 10);
    if (isNaN(dismissedAt)) {
      setShouldShow(true);
      return;
    }

    const cooldownMs = cooldownDays * 24 * 60 * 60 * 1000;
    if (Date.now() - dismissedAt > cooldownMs) {
      setShouldShow(true);
    }
  }, [promptType, resource, storageKey, cooldownDays]);

  const dismiss = useCallback(() => {
    if (promptType === 'soft') {
      safeLocalStorage.setItem(storageKey, String(Date.now()));
      safeSessionStorage.setItem(`${STORAGE_PREFIX}${resource}_session`, '1');
      notifyStorageDegradation();
    }
    setShouldShow(false);
  }, [promptType, storageKey, resource]);

  const recordImpression = useCallback(() => {
    if (promptType === 'soft') {
      safeSessionStorage.setItem(`${STORAGE_PREFIX}${resource}_session`, '1');
    }
  }, [promptType, resource]);

  return { shouldShow, dismiss, recordImpression };
}
