'use client';

import { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

function formatAge(date: Date): string {
  const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return 'over a day ago';
}

interface StaleDataBannerProps {
  visible: boolean;
  onRetry?: () => void;
  context?: string;
  lastSuccessAt?: Date | null;
}

export function StaleDataBanner({ visible, onRetry, context, lastSuccessAt }: StaleDataBannerProps) {
  const [retrying, setRetrying] = useState(false);
  const [ageLabel, setAgeLabel] = useState('');

  useEffect(() => {
    if (!visible || !lastSuccessAt) {
      setAgeLabel('');
      return;
    }
    setAgeLabel(formatAge(lastSuccessAt));
    const id = setInterval(() => setAgeLabel(formatAge(lastSuccessAt)), 15_000);
    return () => clearInterval(id);
  }, [visible, lastSuccessAt]);

  const handleRetry = useCallback(async () => {
    if (retrying || !onRetry) return;
    setRetrying(true);
    try {
      await onRetry();
    } finally {
      setRetrying(false);
    }
  }, [onRetry, retrying]);

  const message = context
    ? `${context} may be outdated`
    : 'Having trouble connecting · Data may be outdated';

  const age = ageLabel ? ` · Last updated ${ageLabel}` : '';

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          className="motion-reduce:transition-none"
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg border mb-4 bg-warning/5 border-warning/20">
            <div className="h-1.5 w-1.5 rounded-full bg-warning animate-pulse motion-reduce:animate-none" />
            <span className="text-2xs text-content-tertiary flex-1">
              {message}{age}
            </span>
            {onRetry && (
              <button
                onClick={handleRetry}
                disabled={retrying}
                aria-label="Retry loading data"
                className="text-2xs font-medium text-warning hover:text-warning/80 transition-colors disabled:opacity-50"
              >
                {retrying ? 'Retrying...' : 'Retry'}
              </button>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
