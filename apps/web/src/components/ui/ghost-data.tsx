'use client';

import { useState, useCallback, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { revealSubtle } from '@/lib/motion-presets';

interface GhostDataProps {
  value: string | undefined;
  fallback: string;
  onRetry?: () => Promise<string | undefined>;
  className?: string;
}

export function GhostData({ value, fallback, onRetry, className }: GhostDataProps) {
  const [retrying, setRetrying] = useState(false);
  const [localValue, setLocalValue] = useState<string | undefined>(undefined);

  const display = localValue ?? value;

  useEffect(() => {
    if (value) setLocalValue(undefined);
  }, [value]);

  const handleRetry = useCallback(async () => {
    if (!onRetry || retrying) return;
    setRetrying(true);
    try {
      const result = await onRetry();
      if (result) setLocalValue(result);
    } finally {
      setRetrying(false);
    }
  }, [onRetry, retrying]);

  if (display) {
    return (
      <AnimatePresence mode="wait">
        <motion.span
          key="value"
          initial={revealSubtle.hidden}
          animate={{ ...revealSubtle.visible, scale: [1, 1.02, 1] }}
          exit={{ opacity: 0 }}
          transition={revealSubtle.visible.transition}
          className={cn('motion-reduce:transition-none', className)}
        >
          {display}
        </motion.span>
      </AnimatePresence>
    );
  }

  return (
    <AnimatePresence mode="wait">
      <motion.span
        key="ghost"
        exit={{ opacity: 0 }}
        transition={{ duration: 0.15 }}
        role={onRetry ? 'button' : undefined}
        tabIndex={onRetry ? 0 : undefined}
        onClick={onRetry ? handleRetry : undefined}
        onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && onRetry) { e.preventDefault(); handleRetry(); } }}
        aria-label={onRetry ? `${fallback}. Click to retry.` : fallback}
        aria-live="polite"
        aria-atomic="true"
        className={cn(
          'inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5',
          'bg-surface-tertiary/60 text-content-tertiary font-mono text-2xs',
          onRetry && 'cursor-pointer hover:bg-surface-tertiary hover:text-content-secondary transition-colors group',
          retrying && 'animate-pulse motion-reduce:animate-none',
          className,
        )}
      >
        {retrying ? '...' : fallback}
        {onRetry && !retrying && (
          <RefreshCw className="h-2.5 w-2.5 opacity-0 group-hover:opacity-100 transition-opacity motion-reduce:opacity-100" />
        )}
      </motion.span>
    </AnimatePresence>
  );
}
