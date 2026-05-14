'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { AlertTriangle } from 'lucide-react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { StatusPulse } from '@/components/ui/status-pulse';
import { Tooltip } from '@/components/ui/tooltip';
import { InfraConfidenceGauge } from '@/components/infrastructure/infra-confidence-gauge';
import { apiClient } from '@/lib/api-client';
import { logger } from '@/lib/logger';
import { useRulesData } from '@/hooks/use-rules-data';
import { cn } from '@/lib/utils';
import { formatRelative } from '@/lib/format-time';
import { useSystemHealth } from '@/contexts/system-health-context';

interface RecentFailure {
  id: string;
  ruleId: string;
  status: string;
  startedAt: string;
}

function formatLastVisit(ms: number): string {
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} minutes`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)} hours`;
  return `${Math.floor(ms / 86_400_000)} days`;
}

interface OpsPulseProps {
  className?: string;
  collapsed?: boolean;
}

export function OpsPulse({ className, collapsed }: OpsPulseProps) {
  const prefersReducedMotion = useReducedMotion();
  const { data: session } = useSession();
  const { getName, error: rulesError, refetch } = useRulesData();
  const systemHealth = useSystemHealth();
  const isAdmin = session?.user.orgRole === 'owner' || session?.user.orgRole === 'admin';
  const [infraConfidence, setInfraConfidence] = useState<number | null>(null);
  const [infraLabel, setInfraLabel] = useState<string | null>(null);
  const infraDegraded = systemHealth.data?.rateLimiter === 'memory-fallback' || systemHealth.data?.policyRateLimiter === 'memory-fallback';
  const infraUnavailable = systemHealth.isStale;
  const [health, setHealth] = useState<'healthy' | 'attention' | 'critical' | null>(null);
  const [recovering, setRecovering] = useState(false);
  const prevHealthRef = useRef<'healthy' | 'attention' | 'critical' | null>(null);
  const [recentFailures, setRecentFailures] = useState<RecentFailure[]>([]);
  const [showPopover, setShowPopover] = useState(false);
  const [error, setError] = useState(false);
  const [sinceLastVisit, setSinceLastVisit] = useState<{ elapsed: number; failureCount: number } | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const fetchHealth = useCallback(() => {
    if (typeof document !== 'undefined' && document.hidden) return;
    apiClient.getExecutions({ status: 'failure', pageSize: 5 })
      .then((res) => {
        const failures = (res.data ?? []).map((e) => ({
          id: e.id,
          ruleId: e.ruleId ?? '',
          status: e.status,
          startedAt: e.startedAt ? new Date(e.startedAt).toISOString() : new Date().toISOString(),
        }));
        setRecentFailures(failures);
        const recentCount = failures.filter((f) => {
          const age = Date.now() - new Date(f.startedAt).getTime();
          return age < 3_600_000;
        }).length;
        const newHealth = recentCount >= 3 ? 'critical' : recentCount >= 1 ? 'attention' : 'healthy';
        const prev = prevHealthRef.current;
        if (prev && (prev === 'critical' || prev === 'attention') && newHealth === 'healthy') {
          setRecovering(true);
          setTimeout(() => setRecovering(false), 5 * 60_000);
        }
        prevHealthRef.current = newHealth;
        setHealth(newHealth);
        setError(false);
      })
      .catch(() => setError(true));

    if (isAdmin) {
      apiClient.getInfrastructureHealth()
        .then((data) => {
          setInfraConfidence(data.infraConfidence);
          setInfraLabel(data.infraConfidenceLabel);
        })
        .catch((err) => { logger.error('Failed to load ops pulse data', { err }); });
    }
  }, [isAdmin]);

  useEffect(() => {
    fetchHealth();
    const interval = setInterval(fetchHealth, 60_000);
    const handleVisibility = () => { if (!document.hidden) fetchHealth(); };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => { clearInterval(interval); document.removeEventListener('visibilitychange', handleVisibility); };
  }, [fetchHealth]);

  useEffect(() => {
    const lastVisitStr = localStorage.getItem('tinyops:last-visit');
    if (lastVisitStr && recentFailures.length > 0) {
      const lastVisit = Number(lastVisitStr);
      const elapsed = Date.now() - lastVisit;
      if (elapsed > 3_600_000) {
        const failuresSince = recentFailures.filter((f) =>
          new Date(f.startedAt).getTime() > lastVisit,
        ).length;
        setSinceLastVisit({ elapsed, failureCount: failuresSince });
      }
    }
    localStorage.setItem('tinyops:last-visit', String(Date.now()));
  }, [recentFailures]);

  useEffect(() => {
    if (!showPopover) return;
    const handler = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setShowPopover(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showPopover]);

  useEffect(() => {
    if (!showPopover) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowPopover(false);
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [showPopover]);

  if (health === null && !error) return null;

  const pulseStatus = error && infraUnavailable ? 'inactive'
    : health === 'critical' ? 'critical'
    : infraDegraded ? 'warning'
    : error ? 'inactive'
    : recovering ? 'warning'
    : health === 'attention' ? 'warning'
    : 'active';
  const label = error && infraUnavailable
    ? 'Unable to check system health. Your webhooks may still be processing normally.'
    : health === 'critical' ? 'Multiple recent failures'
    : infraDegraded ? 'System using backup method'
    : error ? 'Unable to check system health'
    : recovering ? 'Recovering. Systems stabilizing.'
    : health === 'attention' ? 'Recent failure detected'
    : 'All systems healthy';

  if (collapsed) {
    return (
      <Tooltip content={label} side="right">
        <button
          type="button"
          aria-label={label}
          aria-expanded={showPopover}
          onClick={() => setShowPopover(!showPopover)}
          className={cn('flex items-center justify-center w-full py-2', className)}
        >
          <StatusPulse status={pulseStatus} />
        </button>
      </Tooltip>
    );
  }

  return (
    <div className={cn('relative', className)} ref={popoverRef}>
      <button
        type="button"
        aria-expanded={showPopover}
        onClick={() => setShowPopover(!showPopover)}
        className="flex items-center gap-2.5 w-full rounded-lg px-3 py-2 text-xs text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary transition-colors"
      >
        <StatusPulse status={pulseStatus} />
        <span className="truncate">{label}</span>
      </button>

      <AnimatePresence>
        {showPopover && (
          <motion.div
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.2, ease: [0.25, 0.46, 0.45, 0.94] }}
            className="absolute bottom-full left-0 mb-2 w-72 rounded-xl border border-edge bg-surface-primary p-4 shadow-xl z-50"
          >
            <p className="text-xs font-medium text-content-primary mb-3">Ops Pulse</p>

            {infraConfidence !== null && (
              <Link
                href="/health/infrastructure"
                onClick={() => setShowPopover(false)}
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 -mx-1 mb-3 hover:bg-surface-secondary transition-colors"
              >
                <InfraConfidenceGauge score={infraConfidence} size={28} />
                <div className="flex flex-col">
                  <span className="text-xs text-content-primary font-medium">{infraConfidence}%</span>
                  <span className="text-2xs text-content-tertiary">{infraLabel}</span>
                </div>
              </Link>
            )}

            {infraDegraded && (
              <div className="rounded-lg bg-warning/5 border border-warning/20 px-3 py-2 mb-3">
                <p className="text-2xs font-medium text-content-primary">
                  System using backup method
                </p>
                <p className="text-2xs text-content-secondary mt-0.5">
                  Rate limit enforcement is temporarily approximate. Your webhooks continue processing. This resolves automatically.
                </p>
              </div>
            )}

            {sinceLastVisit && sinceLastVisit.failureCount > 0 && (
              <div className="rounded-lg bg-warning/5 border border-warning/20 px-3 py-2 mb-3">
                <p className="text-2xs text-warning">
                  Since you were last here ({formatLastVisit(sinceLastVisit.elapsed)} ago): {sinceLastVisit.failureCount} failure{sinceLastVisit.failureCount !== 1 ? 's' : ''}
                </p>
              </div>
            )}

            {rulesError && (
              <button
                onClick={refetch}
                className="flex items-center gap-1.5 text-2xs text-amber-500 mb-2 hover:underline"
              >
                <AlertTriangle className="h-3 w-3" />
                Rule names unavailable. Tap to retry.
              </button>
            )}

            {recentFailures.length === 0 ? (
              <p className="text-xs text-content-tertiary py-4 text-center">All clear. No recent failures.</p>
            ) : (
              <div className="space-y-2">
                {recentFailures.map((f) => (
                  <div key={f.id} className="flex items-center gap-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-danger shrink-0" />
                    <span className="text-xs text-content-secondary truncate flex-1">{getName(f.ruleId)}</span>
                    <span className="text-2xs text-content-tertiary shrink-0">{formatRelative(f.startedAt)}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between mt-3 pt-3 border-t border-edge">
              <Link
                href="/logs?status=failure"
                onClick={() => setShowPopover(false)}
                className="text-2xs text-accent hover:text-accent-muted transition-colors"
              >
                View all activity
              </Link>
              <Link
                href="/health"
                onClick={() => setShowPopover(false)}
                className="text-2xs text-content-tertiary hover:text-content-secondary transition-colors"
              >
                Full health →
              </Link>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
