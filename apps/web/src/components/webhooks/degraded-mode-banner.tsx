'use client';

import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { AlertTriangle, CheckCircle, X } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';
import { useSystemHealth } from '@/contexts/system-health-context';
import type { SystemHealthResponse } from '@tinyops/shared';

function getWorstStatus(data: SystemHealthResponse | null): 'healthy' | 'degraded' {
  if (!data) return 'healthy';
  if (data.rateLimiter === 'memory-fallback' || data.policyRateLimiter === 'memory-fallback') {
    return 'degraded';
  }
  return 'healthy';
}

export function DegradedModeBanner() {
  const { data } = useSystemHealth();
  const prefersReducedMotion = useReducedMotion();
  const [consecutiveDegraded, setConsecutiveDegraded] = useState(0);
  const [consecutiveHealthy, setConsecutiveHealthy] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);
  const dismissedAtRef = useRef<number>(0);
  const degradedAtRef = useRef<number>(0);
  const recoveryTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const consecutiveDegradedRef = useRef(consecutiveDegraded);
  consecutiveDegradedRef.current = consecutiveDegraded;
  const dismissedRef = useRef(dismissed);
  dismissedRef.current = dismissed;
  const wasDismissedRef = useRef(false);
  const isFlapping = data?.policyRateLimiterFlapping ?? false;
  const minDisplayRef = useRef<number>(0);

  useEffect(() => {
    if (!data) return;
    const isDegraded = getWorstStatus(data) === 'degraded';
    if (isDegraded) {
      setConsecutiveDegraded((c) => c + 1);
      setConsecutiveHealthy(0);
      setShowRecovery(false);
      if (!degradedAtRef.current) degradedAtRef.current = Date.now();
      if (!minDisplayRef.current) minDisplayRef.current = Date.now();
      if (dismissedRef.current && degradedAtRef.current > dismissedAtRef.current) {
        setDismissed(false);
      }
    } else {
      setConsecutiveHealthy((c) => c + 1);
      if (consecutiveDegradedRef.current >= 2) {
        setShowRecovery(true);
        recoveryTimerRef.current = setTimeout(() => {
          setShowRecovery(false);
          degradedAtRef.current = 0;
          minDisplayRef.current = 0;
        }, 10_000);
        if (wasDismissedRef.current) {
          toast.success('Rate limiting restored', {
            description: 'All systems operating normally.',
            duration: 6000,
          });
          wasDismissedRef.current = false;
        }
      }
      setConsecutiveDegraded(0);
    }
  }, [data]);

  useEffect(() => {
    return () => {
      if (recoveryTimerRef.current) clearTimeout(recoveryTimerRef.current);
    };
  }, []);

  const handleDismiss = () => {
    setDismissed(true);
    dismissedAtRef.current = Date.now();
    wasDismissedRef.current = true;
  };

  const showDegradedBanner = consecutiveDegraded >= 2 && !dismissed;
  const showRecoveryBanner = showRecovery && consecutiveHealthy >= 2 && !showDegradedBanner;

  if (minDisplayRef.current && Date.now() - minDisplayRef.current < 5000 && !showDegradedBanner && !showRecoveryBanner) {
    return null;
  }

  if (!showDegradedBanner && !showRecoveryBanner) return null;

  const motionProps = prefersReducedMotion
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
    : { initial: { opacity: 0, y: -8 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -8 }, transition: { duration: 0.2 } };

  const flappingClass = isFlapping && showDegradedBanner
    ? prefersReducedMotion
      ? 'border-dashed border-status-warning/40'
      : 'border-status-warning/20 bg-[linear-gradient(90deg,rgb(var(--status-warning)/0.04)_0%,transparent_50%,rgb(var(--status-warning)/0.04)_100%)] bg-[length:200%_100%] animate-shimmer'
    : '';

  return (
    <AnimatePresence>
      <motion.div
        {...motionProps}
        className={`sticky top-0 z-40 rounded-lg border px-4 py-3 mb-4 ${
          showRecoveryBanner
            ? 'border-status-success/20 bg-status-success-subtle'
            : flappingClass || 'border-status-warning/20 bg-status-warning-subtle'
        }`}
        role="alert"
        aria-live="polite"
      >
        <div className="flex items-start gap-3">
          {showRecoveryBanner ? (
            <CheckCircle className="h-4 w-4 text-status-success shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-status-warning shrink-0 mt-0.5" />
          )}
          <div className="flex-1 min-w-0">
            <p className="text-xs text-content-primary font-medium">
              {showRecoveryBanner
                ? 'All systems operating normally'
                : isFlapping
                  ? 'Connection unstable. Recovering automatically.'
                  : 'Temporary rate limit adjustment'}
            </p>
            <p className="text-2xs text-content-secondary mt-0.5">
              {showRecoveryBanner
                ? 'Rate limit enforcement is back to full operation. All your webhook integrations are processing normally.'
                : isFlapping
                  ? 'Rate limiting is experiencing brief interruptions. Your webhooks continue processing. Some deliveries may receive temporary 429 responses — GitHub retries these automatically.'
                  : 'Rate limiting is using a backup method. Your webhooks continue processing normally. This typically resolves within minutes.'}
              {!showRecoveryBanner && (
                <>
                  {' '}
                  <Link href="/help/rate-limiter#policy-webhooks" className="text-accent hover:underline">
                    Learn more
                  </Link>
                </>
              )}
            </p>
          </div>
          {!showRecoveryBanner && (
            <button
              onClick={handleDismiss}
              aria-label="Dismiss system notification"
              className="shrink-0 p-1 hover:bg-surface-secondary rounded transition-colors"
            >
              <X className="h-3 w-3 text-content-tertiary" />
            </button>
          )}
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
