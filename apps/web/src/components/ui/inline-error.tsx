'use client';

import Link from 'next/link';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface InlineErrorProps {
  message: string;
  detail?: string;
  onRetry?: () => void;
  retrying?: boolean;
  compact?: boolean;
  visible?: boolean;
  className?: string;
  recoveryUrl?: string;
  recoveryLabel?: string;
}

export function InlineError({ message, detail, onRetry, retrying, compact, visible = true, className, recoveryUrl, recoveryLabel }: InlineErrorProps) {
  const content = compact ? (
    <div role="alert" className={cn('flex items-center gap-2 p-3 rounded-lg bg-warning/5 border border-warning/10', className)}>
      <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0" />
      <p className="text-xs text-content-secondary">{message}</p>
      {onRetry && (
        <button
          onClick={onRetry}
          disabled={retrying}
          className="text-xs text-accent hover:underline ml-auto shrink-0 rounded px-1.5 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
        >
          {retrying ? 'Retrying...' : 'Retry'}
        </button>
      )}
    </div>
  ) : (
    <div role="alert" className={cn('flex flex-col items-center justify-center py-12 text-center gap-3', className)}>
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-tertiary">
        <AlertTriangle className="h-4.5 w-4.5 text-warning" />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium text-content-primary">{message}</p>
        {detail && <p className="text-xs text-content-tertiary">{detail}</p>}
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry} disabled={retrying}>
          <RefreshCw className={cn('h-3.5 w-3.5', retrying && 'animate-spin')} />
          Retry
        </Button>
      )}
      {recoveryUrl && (
        <Link href={recoveryUrl} className="text-sm text-accent hover:underline" aria-label={recoveryLabel || `Fix: ${message}`}>
          {recoveryLabel || 'View details'}
        </Link>
      )}
    </div>
  );

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          className="overflow-hidden"
        >
          {content}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
