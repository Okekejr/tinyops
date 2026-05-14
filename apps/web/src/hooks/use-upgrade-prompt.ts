'use client';

import { useState, useCallback, useEffect } from 'react';

interface UseUpgradePromptOptions {
  resource: string;
  promptType: 'soft' | 'hard';
  cooldownDays?: number;
}

const STORAGE_PREFIX = 'tinyops_upgrade_prompt_';

export function useUpgradePrompt(options: UseUpgradePromptOptions) {
  const { resource, promptType, cooldownDays = promptType === 'soft' ? 7 : 0 } = options;
  const storageKey = `${STORAGE_PREFIX}${resource}_dismissed`;

  const [shouldShow, setShouldShow] = useState(() => {
    if (promptType === 'hard') return true;
    if (typeof window === 'undefined') return false;

    const stored = localStorage.getItem(storageKey);
    if (!stored) return true;

    const dismissedAt = parseInt(stored, 10);
    if (isNaN(dismissedAt)) return true;

    const cooldownMs = cooldownDays * 24 * 60 * 60 * 1000;
    return Date.now() - dismissedAt > cooldownMs;
  });

  useEffect(() => {
    if (promptType === 'soft') {
      const sessionKey = `${STORAGE_PREFIX}${resource}_session`;
      const shown = sessionStorage.getItem(sessionKey);
      if (shown) {
        setShouldShow(false);
      }
    }
  }, [promptType, resource]);

  const dismiss = useCallback(() => {
    if (promptType === 'soft') {
      localStorage.setItem(storageKey, String(Date.now()));
      sessionStorage.setItem(`${STORAGE_PREFIX}${resource}_session`, '1');
    }
    setShouldShow(false);
  }, [promptType, storageKey, resource]);

  const recordImpression = useCallback(() => {
    if (promptType === 'soft') {
      sessionStorage.setItem(`${STORAGE_PREFIX}${resource}_session`, '1');
    }
  }, [promptType, resource]);

  return { shouldShow, dismiss, recordImpression };
}
