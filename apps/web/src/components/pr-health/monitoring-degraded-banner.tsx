'use client';

import { motion, AnimatePresence } from 'framer-motion';
import { useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatRelative } from '@/lib/format-time';

interface MonitoringDegradedBannerProps {
  degradedAt: string | null;
  degradedReason: string | null;
  recoveryAttempts: number;
  lastRecoveryAt?: string | null;
  maxRecoveryAttempts?: number;
  onReactivate?: () => void;
}

const DISMISS_STORAGE_KEY = 'tinyops:pr-health:degraded-dismissed';
const DISMISS_EXPIRY_MS = 2 * 60 * 60 * 1000;

export function MonitoringDegradedBanner({
  degradedAt,
  degradedReason,
  recoveryAttempts,
  lastRecoveryAt,
  maxRecoveryAttempts = 3,
  onReactivate,
}: MonitoringDegradedBannerProps) {
  const hoursSinceDegraded = degradedAt
    ? (Date.now() - new Date(degradedAt).getTime()) / 3_600_000
    : 0;

  const canDismiss = hoursSinceDegraded > 1;

  const [dismissed, setDismissed] = useState(() => {
    if (!canDismiss) return false;
    if (typeof window === 'undefined') return false;
    const stored = localStorage.getItem(DISMISS_STORAGE_KEY);
    if (!stored) return false;
    return Date.now() - Number(stored) < DISMISS_EXPIRY_MS;
  });

  if (dismissed) return null;

  const handleDismiss = () => {
    localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now()));
    setDismissed(true);
  };

  const exhaustedRecovery = recoveryAttempts >= maxRecoveryAttempts;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, height: 0 }}
        animate={{ opacity: 1, height: 'auto' }}
        exit={{ opacity: 0, height: 0 }}
        role="alert"
        aria-live="assertive"
      >
        <div className="flex items-center gap-3 rounded-xl border border-danger/20 bg-danger/[0.06] px-4 py-3">
          <span className="relative flex h-2 w-2 shrink-0">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-danger opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-danger" />
          </span>

          <div className="flex-1 min-w-0">
            <p className="text-sm text-content-primary">
              {exhaustedRecovery
                ? 'Monitoring interrupted — automatic recovery exhausted. Re-activate manually to resume.'
                : 'Monitoring interrupted — repo switch failed to complete.'}
            </p>
            {degradedReason && (
              <p className="text-xs text-content-tertiary mt-0.5 truncate">{degradedReason}</p>
            )}
            {!exhaustedRecovery && recoveryAttempts > 0 && (
              <p className="text-xs text-content-tertiary mt-0.5">
                Automatic recovery attempted {recoveryAttempts} of {maxRecoveryAttempts} times
                {lastRecoveryAt ? ` (last ${formatRelative(lastRecoveryAt)})` : ''}.
              </p>
            )}
            {!exhaustedRecovery && recoveryAttempts === 0 && (
              <p className="text-xs text-content-tertiary mt-0.5">
                We&apos;ll attempt automatic recovery shortly.
              </p>
            )}
          </div>

          {onReactivate ? (
            <Button size="sm" onClick={onReactivate}>
              {exhaustedRecovery ? 'Re-activate monitoring' : 'Set up monitoring'}
            </Button>
          ) : (
            <span className="text-xs text-content-tertiary shrink-0">
              Ask your admin to re-activate monitoring
            </span>
          )}
          {canDismiss && (
            <button
              onClick={handleDismiss}
              className="text-content-tertiary hover:text-content-secondary transition-colors"
              aria-label="Dismiss notification"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
