'use client';

import { useEffect, useRef, useCallback } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ShieldCheck, CheckCircle2, X } from 'lucide-react';
import Link from 'next/link';

const AUTO_DISMISS_MS = 8000;
const AUTO_DISMISS_REDUCED_MS = 5000;

interface SessionCompleteStateProps {
  accepted: number;
  dismissed: number;
  snoozed: number;
  onDismiss: () => void;
}

export function SessionCompleteState({
  accepted,
  dismissed,
  snoozed,
  onDismiss,
}: SessionCompleteStateProps) {
  const reducedMotion = useReducedMotion();
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const timerRef = useRef<ReturnType<typeof setTimeout>>();
  const pausedAtRef = useRef<number | null>(null);
  const remainingRef = useRef(reducedMotion ? AUTO_DISMISS_REDUCED_MS : AUTO_DISMISS_MS);
  const startedAtRef = useRef(Date.now());

  const dismiss = useCallback(() => {
    onDismissRef.current();
  }, []);

  useEffect(() => {
    const duration = reducedMotion ? AUTO_DISMISS_REDUCED_MS : AUTO_DISMISS_MS;
    remainingRef.current = duration;
    startedAtRef.current = Date.now();

    timerRef.current = setTimeout(dismiss, duration);

    const handleVisibility = () => {
      if (document.hidden) {
        if (timerRef.current) clearTimeout(timerRef.current);
        const elapsed = Date.now() - startedAtRef.current;
        remainingRef.current = Math.max(0, remainingRef.current - elapsed);
        pausedAtRef.current = Date.now();
      } else {
        pausedAtRef.current = null;
        startedAtRef.current = Date.now();
        timerRef.current = setTimeout(dismiss, remainingRef.current);
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [dismiss, reducedMotion]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const hasOpenDialog = document.querySelector('[role="dialog"][data-state="open"], [data-radix-dialog-overlay]');
        if (!hasOpenDialog) dismiss();
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [dismiss]);

  const isPositive = accepted > 0;
  const heading = isPositive ? 'All caught up' : 'All reviewed';
  const subtitle = isPositive
    ? 'Your new rules are observing in the background.'
    : 'We’ll surface new suggestions as we spot them.';
  const Icon = isPositive ? ShieldCheck : CheckCircle2;
  const iconColorClass = isPositive ? 'text-success' : 'text-content-secondary';
  const iconBgClass = isPositive ? 'bg-success/10' : 'bg-surface-tertiary';

  const parts: string[] = [];
  if (accepted > 0) parts.push(`${accepted} ${accepted === 1 ? 'rule' : 'rules'} created`);
  if (dismissed > 0) parts.push(`${dismissed} dismissed`);
  if (snoozed > 0) parts.push(`${snoozed} snoozed`);
  const statsLine = parts.join(', ');

  const ariaLabel = `All suggestions reviewed: ${statsLine}. Dismisses automatically, press Escape to dismiss now.`;
  const duration = reducedMotion ? AUTO_DISMISS_REDUCED_MS : AUTO_DISMISS_MS;

  return (
    <motion.div
      role="status"
      aria-label={ariaLabel}
      initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
      transition={{ duration: reducedMotion ? 0 : 0.25 }}
      className="relative rounded-xl border border-edge bg-surface-secondary/50 p-6 sm:p-8 text-center overflow-hidden"
    >
      <button
        onClick={dismiss}
        className="absolute top-3 right-3 p-1.5 rounded-lg text-content-tertiary hover:text-content-secondary hover:bg-surface-tertiary/50 transition-colors z-20"
        aria-label="Dismiss"
      >
        <X className="h-3.5 w-3.5" />
      </button>

      {isPositive && (
        <motion.div
          className="absolute inset-0 pointer-events-none"
          initial={{ opacity: 0 }}
          animate={{ opacity: [0.08, 0.14, 0.08] }}
          transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }}
          style={{
            background: 'radial-gradient(circle at 50% 40%, rgb(var(--emerald-3) / 0.15) 0%, transparent 70%)',
          }}
        />
      )}

      <motion.div
        layoutId="empty-state-icon"
        className={`flex h-14 w-14 items-center justify-center rounded-2xl ${iconBgClass} mx-auto mb-4 relative z-10`}
        initial={reducedMotion ? undefined : { scale: 0.8 }}
        animate={{ scale: 1 }}
        transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 400, damping: 20 }}
      >
        <Icon className={`h-6 w-6 ${iconColorClass}`} />
      </motion.div>

      <motion.p
        className="text-sm font-semibold text-content-primary mb-1 relative z-10"
        initial={reducedMotion ? undefined : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reducedMotion ? { duration: 0 } : { duration: 0.2, delay: 0.08, ease: 'easeOut' }}
      >
        {heading}
      </motion.p>

      <motion.p
        className="text-xs text-content-secondary mb-3 relative z-10 tabular-nums"
        initial={reducedMotion ? undefined : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reducedMotion ? { duration: 0 } : { duration: 0.2, delay: 0.16, ease: 'easeOut' }}
      >
        {statsLine}
      </motion.p>

      <motion.p
        className="text-xs text-content-tertiary relative z-10"
        initial={reducedMotion ? undefined : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={reducedMotion ? { duration: 0 } : { duration: 0.2, delay: 0.24 }}
      >
        {subtitle}
      </motion.p>

      {accepted > 0 && (
        <motion.div
          className="mt-4 relative z-10"
          initial={reducedMotion ? undefined : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={reducedMotion ? { duration: 0 } : { duration: 0.2, delay: 0.3 }}
        >
          <Link
            href="/rules"
            className="inline-block py-2 text-xs font-medium text-accent hover:text-accent/80 transition-colors"
          >
            View created rules
          </Link>
        </motion.div>
      )}

      {!reducedMotion ? (
        <motion.div
          className="absolute bottom-0 left-0 h-0.5 bg-content-tertiary/40 rounded-full origin-left"
          aria-hidden="true"
          initial={{ scaleX: 1 }}
          animate={{ scaleX: 0 }}
          transition={{ duration: duration / 1000, ease: 'linear' }}
        />
      ) : (
        <p className="text-2xs text-content-tertiary mt-3 relative z-10">
          Dismisses automatically
        </p>
      )}
    </motion.div>
  );
}
