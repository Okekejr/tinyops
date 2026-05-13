'use client';

import { useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { AlertTriangle, XCircle, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatDuration } from '@/lib/format-duration';
import { formatRelative } from '@/lib/format-time';
import { toast } from 'sonner';

const CANCEL_BUTTON_THRESHOLD_MS = 2 * 60 * 1000;

interface Props {
  operation: 'scan' | 'switch';
  startedAt: string;
  ttlExpiresAt?: string | null;
  isOtherUser?: boolean;
  onForceCancel: () => Promise<void>;
  onKeepWaiting: () => void;
}

export function OperationStuckWarning({ operation, startedAt, ttlExpiresAt, isOtherUser, onForceCancel, onKeepWaiting }: Props) {
  const [cancelling, setCancelling] = useState(false);
  const [confirmStep, setConfirmStep] = useState(false);
  const shouldReduceMotion = useReducedMotion();
  const elapsed = Date.now() - new Date(startedAt).getTime();
  const ttlRemainingMs = ttlExpiresAt ? Math.max(0, new Date(ttlExpiresAt).getTime() - Date.now()) : null;
  const showCancelButton = elapsed > CANCEL_BUTTON_THRESHOLD_MS;

  const handleCancel = async () => {
    if (!confirmStep) {
      setConfirmStep(true);
      return;
    }
    setCancelling(true);
    try {
      await onForceCancel();
      toast.success(`${operation === 'scan' ? 'Scan' : 'Switch'} stopped. You can start a new one.`);
    } catch {
      toast.error('Failed to stop operation. It will auto-clear within 10 minutes.');
    } finally {
      setCancelling(false);
      setConfirmStep(false);
    }
  };

  return (
    <motion.div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      initial={shouldReduceMotion ? {} : { opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={shouldReduceMotion ? { duration: 0 } : undefined}
      className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-4"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="h-4 w-4 text-amber-400 mt-0.5 shrink-0" />
        <div className="flex-1 space-y-2">
          <p className="text-sm font-medium text-content-primary">
            {operation === 'scan' ? 'Scan' : 'Repo switch'} appears stuck
          </p>
          <p className="text-xs text-content-tertiary">
            Started {formatRelative(startedAt)} with no progress.
            {isOtherUser && ' Another team member initiated this operation.'}
            {ttlRemainingMs != null && ttlRemainingMs > 0 && ` Will auto-stop in ${formatDuration(ttlRemainingMs)}.`}
            {!showCancelButton && ` Cancel available in ${formatDuration(CANCEL_BUTTON_THRESHOLD_MS - elapsed)}.`}
          </p>
          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            {showCancelButton && (
              <Button
                size="sm"
                variant={confirmStep ? 'danger' : 'secondary'}
                onClick={handleCancel}
                disabled={cancelling}
                aria-label="Cancel the stuck operation so you can start a new one"
              >
                <XCircle className="h-3 w-3 mr-1.5" />
                {cancelling ? 'Cancelling...' : confirmStep ? 'Click again to confirm' : 'Cancel operation'}
              </Button>
            )}
            {!confirmStep && (
              <Button size="sm" variant="ghost" onClick={onKeepWaiting} aria-label="Reset stall timer and keep monitoring">
                <Clock className="h-3 w-3 mr-1.5" />
                Keep waiting
              </Button>
            )}
          </div>
        </div>
      </div>
    </motion.div>
  );
}
