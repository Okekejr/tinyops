'use client';

import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { AlertTriangle, CheckCircle, ChevronDown, ChevronUp } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';
import { useSystemHealth } from '@/contexts/system-health-context';
import type { SystemHealthResponse } from '@tinyops/shared';

function getDegradedSystems(data: SystemHealthResponse | null): string[] {
  if (!data) return [];
  return [
    data.rateLimiter === 'memory-fallback' && 'Webhook rate limiting',
    data.policyRateLimiter === 'memory-fallback' && 'Policy rate limiting',
    data.dedup?.mode === 'memory-fallback' && 'Deduplication',
  ].filter(Boolean) as string[];
}

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

export function DegradedModeBanner() {
  const { data } = useSystemHealth();
  const prefersReducedMotion = useReducedMotion();
  const [consecutiveDegraded, setConsecutiveDegraded] = useState(0);
  const [consecutiveHealthy, setConsecutiveHealthy] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [minimized, setMinimized] = useState(false);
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

  const degradedSystems = getDegradedSystems(data);
  const degradedDuration = degradedAtRef.current ? Date.now() - degradedAtRef.current : 0;

  const tier = degradedSystems.length === 0
    ? 0
    : degradedDuration > 600_000 || degradedSystems.length >= 3
      ? 3
      : degradedDuration > 300_000
        ? 2
        : 1;

  useEffect(() => {
    if (!data) return;
    const isDegraded = degradedSystems.length > 0;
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
        const duration = degradedAtRef.current
          ? Math.round((Date.now() - degradedAtRef.current) / 1000)
          : null;
        if (recoveryTimerRef.current) clearTimeout(recoveryTimerRef.current);
        recoveryTimerRef.current = setTimeout(() => {
          setShowRecovery(false);
          degradedAtRef.current = 0;
          minDisplayRef.current = 0;
        }, 10_000);
        if (wasDismissedRef.current) {
          toast.success('All systems back to normal.', {
            id: 'infra-recovery',
            description: duration ? `Temporary protection was active for ${formatDuration(duration)}.` : undefined,
            duration: 8000,
          });
          wasDismissedRef.current = false;
        }
      }
      setConsecutiveDegraded(0);
      setMinimized(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  useEffect(() => {
    return () => {
      if (recoveryTimerRef.current) clearTimeout(recoveryTimerRef.current);
    };
  }, []);

  const handleDismiss = () => {
    if (tier === 3) {
      setMinimized(true);
    } else {
      setDismissed(true);
      dismissedAtRef.current = Date.now();
      wasDismissedRef.current = true;
    }
  };

  const showDegradedBanner = consecutiveDegraded >= 2 && !dismissed;
  const showRecoveryBanner = showRecovery && consecutiveHealthy >= 2 && !showDegradedBanner;

  if (minDisplayRef.current && Date.now() - minDisplayRef.current < 5000 && !showDegradedBanner && !showRecoveryBanner) {
    return null;
  }

  if (!showDegradedBanner && !showRecoveryBanner) return null;

  // Tier 1: thin gradient bar only (suppress if flapping)
  if (showDegradedBanner && tier === 1 && !isFlapping) {
    return (
      <div className="sticky top-0 z-40 h-0.5 mb-2 rounded-full bg-gradient-to-r from-amber-500 to-amber-400" />
    );
  }
  if (showDegradedBanner && tier === 1 && isFlapping) {
    return null;
  }

  // Tier 3 minimized state
  if (showDegradedBanner && minimized) {
    return (
      <button
        onClick={() => setMinimized(false)}
        className="sticky top-0 z-40 w-full h-1 mb-2 rounded-full bg-gradient-to-r from-red-500 to-amber-500 cursor-pointer hover:opacity-80 transition-opacity"
        aria-label="Infrastructure degraded. Click to expand."
        aria-expanded={false}
      />
    );
  }

  const motionProps = prefersReducedMotion
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
    : { initial: { opacity: 0, y: -8 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -8 }, transition: { duration: 0.2 } };

  const flappingClass = isFlapping && showDegradedBanner
    ? 'border-dashed border-status-warning/40'
    : '';

  const borderClass = showRecoveryBanner
    ? 'border-status-success/20 bg-status-success-subtle'
    : tier === 3
      ? flappingClass || 'border-red-500/20 bg-red-500/5'
      : flappingClass || 'border-status-warning/20 bg-status-warning-subtle';

  const bannerMessage = degradedSystems.length === 1
    ? `${degradedSystems[0]} is in temporary protection mode`
    : `${degradedSystems.length} systems in temporary protection mode`;

  return (
    <AnimatePresence>
      <motion.div
        {...motionProps}
        className={`sticky top-0 z-40 rounded-lg border px-4 py-3 mb-4 ${borderClass}`}
        role="alert"
        aria-live="polite"
      >
        <div className="flex items-start gap-3">
          {showRecoveryBanner ? (
            <CheckCircle className="h-4 w-4 text-status-success shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className={`h-4 w-4 shrink-0 mt-0.5 ${tier === 3 ? 'text-red-400' : 'text-status-warning'}`} />
          )}
          <div className="flex-1 min-w-0">
            <p className="text-xs text-content-primary font-medium">
              {showRecoveryBanner
                ? 'All systems back to normal'
                : isFlapping
                  ? 'Connection unstable. Recovering automatically.'
                  : bannerMessage}
            </p>
            <p className="text-2xs text-content-secondary mt-0.5">
              {showRecoveryBanner
                ? 'All protections are back to full operation. Your integrations are processing normally.'
                : isFlapping
                  ? 'Rate limiting is experiencing brief interruptions. Your webhooks continue processing. Some deliveries may receive temporary 429 responses — GitHub retries these automatically.'
                  : 'Your data is safe. Protections are still active with slightly reduced accuracy.'}
              {!showRecoveryBanner && degradedSystems.length > 1 && (
                <span className="block mt-1 text-content-tertiary">
                  Affected: {degradedSystems.join(', ')}
                </span>
              )}
              {!showRecoveryBanner && (
                <>
                  {' '}
                  <Link href="/help/rate-limiter#policy-webhooks" className="text-accent hover:underline focus:underline focus:outline-none">
                    Learn more
                  </Link>
                </>
              )}
            </p>
          </div>
          {!showRecoveryBanner && (
            <button
              onClick={handleDismiss}
              aria-label={tier === 3 ? 'Minimize notification' : 'Dismiss notification'}
              className="shrink-0 p-1 hover:bg-surface-secondary rounded transition-colors"
            >
              {tier === 3 ? (
                <ChevronDown className="h-3 w-3 text-content-tertiary" />
              ) : (
                <ChevronUp className="h-3 w-3 text-content-tertiary" />
              )}
            </button>
          )}
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
