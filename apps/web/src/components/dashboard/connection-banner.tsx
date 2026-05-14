'use client';

import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { RefreshCw, X } from 'lucide-react';
import { toast } from 'sonner';
import { useConnectionStatus } from '@/components/providers/connection-status-provider';

export function ConnectionBanner() {
  const { status, manualRetries, retry } = useConnectionStatus();
  const shouldReduceMotion = useReducedMotion();
  const [dismissed, setDismissed] = useState(false);
  const prevStatusRef = useRef(status);
  const disconnectedAtRef = useRef<number | null>(null);

  useEffect(() => {
    if (status !== 'connected' && !disconnectedAtRef.current) {
      disconnectedAtRef.current = Date.now();
    }

    if (prevStatusRef.current !== 'connected' && status === 'connected') {
      setDismissed(false);
      const duration = disconnectedAtRef.current ? Date.now() - disconnectedAtRef.current : 0;
      if (duration > 30_000) {
        toast.success('Reconnected. Data is current.', { duration: 3500 });
      }
      disconnectedAtRef.current = null;
    }

    if (status !== 'connected') {
      setDismissed(false);
    }

    prevStatusRef.current = status;
  }, [status]);

  const showBanner = status !== 'connected' && !dismissed;
  const isPersistent = manualRetries >= 3;

  return (
    <AnimatePresence>
      {showBanner && (
        <motion.div
          initial={shouldReduceMotion ? { opacity: 1 } : { height: 0, opacity: 0 }}
          animate={{ height: 36, opacity: 1 }}
          exit={shouldReduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
          transition={shouldReduceMotion
            ? { duration: 0 }
            : {
                height: { type: 'spring', stiffness: 400, damping: 30 },
                opacity: { duration: 0.15 },
              }
          }
          className="flex items-center justify-center gap-2 px-4 border-b border-warning/20 bg-warning/5 overflow-hidden"
          role="status"
          aria-live="polite"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-warning animate-pulse shrink-0" />
          <span className="text-2xs text-content-secondary">
            {isPersistent
              ? 'Persistent connection issue. Your data is safe.'
              : status === 'degraded'
                ? 'Reconnecting...'
                : 'Connection interrupted.'}
          </span>
          {isPersistent ? (
            <button
              onClick={() => window.location.reload()}
              className="text-2xs text-accent hover:text-accent/80 font-medium ml-1"
            >
              Refresh page
            </button>
          ) : (
            <button
              onClick={retry}
              className="text-2xs text-accent hover:text-accent/80 font-medium ml-1 inline-flex items-center gap-1"
            >
              <RefreshCw className="h-2.5 w-2.5" />
              Retry
            </button>
          )}
          <button
            onClick={() => setDismissed(true)}
            className="ml-1 text-content-tertiary hover:text-content-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 rounded p-0.5"
            aria-label="Dismiss"
          >
            <X className="h-3 w-3" />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
