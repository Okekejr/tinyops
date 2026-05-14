'use client';

import { useEffect, useCallback } from 'react';

interface UseApprovalShortcutsOptions {
  enabled: boolean;
  onApprove: () => void;
  onDeny: () => void;
  onNext?: () => void;
  onPrevious?: () => void;
  onHelp?: () => void;
  onEscape?: () => void;
  onContext?: () => void;
}

export function useApprovalShortcuts({
  enabled,
  onApprove,
  onDeny,
  onNext,
  onPrevious,
  onHelp,
  onEscape,
  onContext,
}: UseApprovalShortcutsOptions) {
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (!enabled) return;

      const target = e.target as HTMLElement;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target.isContentEditable
      ) return;

      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.shiftKey && e.key !== '?') return;

      const key = e.key.toLowerCase();

      if (key === 'a') {
        e.preventDefault();
        onApprove();
      } else if (key === 'd') {
        e.preventDefault();
        onDeny();
      } else if (key === 'n' && onNext) {
        e.preventDefault();
        onNext();
      } else if (key === 'p' && onPrevious) {
        e.preventDefault();
        onPrevious();
      } else if (key === 'c' && onContext) {
        e.preventDefault();
        onContext();
      } else if (key === '?' && onHelp) {
        e.preventDefault();
        onHelp();
      } else if (key === 'escape' && onEscape) {
        e.preventDefault();
        onEscape();
      }
    },
    [enabled, onApprove, onDeny, onNext, onPrevious, onHelp, onEscape, onContext],
  );

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown]);
}
