'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, HelpCircle, AlertCircle, CheckCircle2 } from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api-client';
import { Skeleton } from '@/components/ui/skeleton';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { Tooltip } from '@/components/ui/tooltip';
import { formatRelative } from '@/lib/format-time';
import { logger } from '@/lib/logger';

interface DeliveryStats {
  attemptedCount: number;
  sentCount: number;
  sendRate: number | null;
  period: string;
}

interface ProcessorHealthResponse {
  processors: Record<string, { status: 'healthy' | 'stale'; lastBeatAt: string | null }>;
  deliveryLogFailures: number;
}

interface DeliveryLogEntry {
  id: string;
  title: string;
  status: string;
  createdAt: string;
}

const PROCESSOR_LABELS: Record<string, string> = {
  'email-delivery': 'Email notifications',
  'digest': 'Daily digests',
  'payment-failure-emails': 'Payment alerts',
  'notification-triggers': 'Event triggers',
  'usage-limit': 'Usage alerts',
  'invitation-reminders': 'Invitation reminders',
};

function getRateColor(rate: number): string {
  if (rate > 98) return 'text-emerald-400';
  if (rate >= 90) return 'text-amber-400';
  return 'text-red-400';
}

function getRateLabel(rate: number): string {
  if (rate > 98) return 'Healthy';
  if (rate >= 90) return 'Delayed';
  return 'Degraded';
}

export function DeliveryConfidence() {
  const [stats, setStats] = useState<DeliveryStats | null>(null);
  const [processorHealth, setProcessorHealth] = useState<ProcessorHealthResponse | null>(null);
  const [recentFailures, setRecentFailures] = useState<DeliveryLogEntry[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(true);
  const animatedRef = useRef(false);
  const counterRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    Promise.all([
      apiClient.getDeliveryStats(),
      apiClient.getProcessorHealth(),
      apiClient.getDeliveryLog({ limit: 5, triggerType: undefined }).catch(() => []),
    ])
      .then(([s, p, log]) => {
        setStats(s);
        setProcessorHealth(p);
        const failed = (log as DeliveryLogEntry[]).filter((e) => e.status === 'failed');
        setRecentFailures(failed);
      })
      .catch((err) => { logger.error('Failed to load delivery stats', { err }); })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!stats || animatedRef.current || stats.sendRate === null) return;
    animatedRef.current = true;
    const el = counterRef.current;
    if (!el) return;
    let start = 0;
    const end = stats.sendRate;
    const duration = 800;
    const startTime = performance.now();
    function animate(now: number) {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      start = end * eased;
      el!.textContent = `${start.toFixed(1)}%`;
      if (progress < 1) requestAnimationFrame(animate);
    }
    requestAnimationFrame(animate);
  }, [stats]);

  if (loading) return <Skeleton className="h-20 rounded-xl" />;
  if (!stats) return null;

  const processors = processorHealth?.processors ?? {};
  const staleProcessors = Object.entries(processors).filter(([, v]) => v.status === 'stale');

  return (
    <div className="rounded-xl border border-edge p-4 space-y-3">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex items-center justify-between w-full text-left"
      >
        <div className="flex items-center gap-3">
          <div className="flex flex-col">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium text-content-primary">Notification Send Rate</span>
              <InfoTooltip text="This measures successful email dispatch. In-app notifications are always delivered instantly." />
            </div>
            {stats.sendRate === null ? (
              <span className="text-xs text-content-tertiary">
                No notifications sent in the last 7 days
              </span>
            ) : stats.sendRate === 100 ? (
              <span className="text-xs text-emerald-400">All notifications sent successfully</span>
            ) : (
              <span className={cn('text-xs', getRateColor(stats.sendRate))}>
                {getRateLabel(stats.sendRate)}
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-3">
          {stats.sendRate !== null && stats.sendRate < 100 && (
            <span ref={counterRef} className={cn('text-lg font-mono font-bold', getRateColor(stats.sendRate))}>
              {stats.sendRate.toFixed(1)}%
            </span>
          )}
          <ChevronDown className={cn('w-4 h-4 text-content-tertiary transition-transform', expanded && 'rotate-180')} />
        </div>
      </button>

      {stats.sendRate !== null && (
        <p className="text-2xs text-content-tertiary">
          {stats.attemptedCount} email{stats.attemptedCount !== 1 ? 's' : ''} sent in the last 7 days. Notifications skipped by your preferences are not counted.
        </p>
      )}

      {staleProcessors.length > 0 && (
        <p className="text-xs text-amber-400">
          Some {PROCESSOR_LABELS[staleProcessors[0][0]] ?? 'notifications'} may be delayed
        </p>
      )}

      {expanded && (
        <div className="pt-2 border-t border-edge space-y-2">
          {processorHealth?.deliveryLogFailures != null && processorHealth.deliveryLogFailures > 0 && (
            <div className="flex items-center gap-1.5 mb-2">
              <Tooltip content="Notifications were still sent — only the delivery record could not be saved. Your actual notifications are unaffected.">
                <button className="inline-flex" aria-label="Delivery metric disclaimer">
                  <AlertCircle className="w-3.5 h-3.5 text-content-secondary cursor-help" />
                </button>
              </Tooltip>
              <span className="text-2xs text-content-tertiary">Metric may be incomplete</span>
            </div>
          )}
          {Object.entries(processors).map(([name, health]) => (
            <div key={name} className="flex items-center gap-2">
              <div className={cn(
                'w-2 h-2 rounded-full',
                health.status === 'healthy' ? 'bg-emerald-400' : 'bg-amber-400',
              )} />
              <span className="text-xs text-content-secondary">
                {PROCESSOR_LABELS[name] ?? name}
              </span>
              <span className={cn(
                'text-2xs ml-auto',
                health.status === 'healthy' ? 'text-content-tertiary' : 'text-amber-400',
              )}>
                {health.status === 'healthy' ? 'Operational' : 'Stale'}
              </span>
            </div>
          ))}
          <div className="pt-2 border-t border-edge space-y-1.5">
            <span className="text-2xs text-content-tertiary font-medium">Recent deliveries</span>
            {recentFailures.length === 0 ? (
              <div className="flex items-center gap-2 text-xs text-emerald-400">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>All notifications delivered successfully</span>
              </div>
            ) : (
              <>
                {recentFailures.slice(0, 3).map((f) => (
                  <div key={f.id} className="flex items-center gap-2 text-xs">
                    <div className="w-1.5 h-1.5 rounded-full bg-danger" />
                    <span className="text-content-secondary truncate flex-1">{f.title}</span>
                    <span className="text-content-tertiary text-2xs">{formatRelative(f.createdAt)}</span>
                  </div>
                ))}
                {recentFailures.length > 3 && (
                  <Link href="/settings?tab=notifications" className="text-2xs text-accent hover:text-accent/80">
                    View all {recentFailures.length} failures
                  </Link>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
