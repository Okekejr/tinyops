'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import { Info } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ContextualInfoProps {
  tooltipKey: string;
  content: string;
  className?: string;
}

function isDismissed(key: string): boolean {
  if (typeof window === 'undefined') return true;
  return localStorage.getItem(`tinyops_tooltip_dismissed_${key}`) === 'true';
}

export function ContextualInfo({ tooltipKey, content, className }: ContextualInfoProps) {
  const [dismissed, setDismissed] = useState(() => isDismissed(tooltipKey));
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const handleDismiss = useCallback(() => {
    localStorage.setItem(`tinyops_tooltip_dismissed_${tooltipKey}`, 'true');
    setDismissed(true);
    setOpen(false);
  }, [tooltipKey]);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  if (dismissed) return null;

  return (
    <div className={cn('relative inline-flex', className)} ref={ref}>
      <button
        onClick={() => setOpen(!open)}
        className="inline-flex"
        aria-label="More info"
      >
        <Info className="h-3 w-3 text-content-tertiary hover:text-content-secondary transition-colors" />
      </button>
      {open && (
        <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 z-[var(--z-tooltip)] rounded-lg bg-surface-elevated border border-edge px-3 py-2 shadow-lg max-w-[240px]">
          <p className="text-2xs text-content-secondary mb-1.5">{content}</p>
          <button
            onClick={handleDismiss}
            className="text-2xs text-accent hover:text-accent-muted transition-colors"
          >
            Got it
          </button>
        </div>
      )}
    </div>
  );
}
