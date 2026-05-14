'use client';

import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDown, ChevronRight, ArrowUp, ArrowDown, RefreshCw, Check, X, Loader2, HelpCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tooltip } from '@/components/ui/tooltip';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { DegradedModeBanner } from '@/components/webhooks/degraded-mode-banner';
import { PolicyRateLimitGauge } from '@/components/settings/policy-rate-limit-gauge';
import { useRateLimitWarning } from '@/hooks/use-rate-limit-warning';
import { useSystemHealth } from '@/contexts/system-health-context';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { toast } from 'sonner';
import type { PolicyWebhookDelivery, PolicyWebhookDeliveryStats, EvaluationAttempt } from '@tinyops/shared';
import { logger } from '@/lib/logger';

const STATUS_COLORS: Record<number, string> = {
  200: 'bg-success',
  401: 'bg-danger',
  403: 'bg-danger',
  413: 'bg-warning',
  415: 'bg-warning',
  429: 'bg-warning',
  500: 'bg-danger',
};

const REJECT_HELP: Record<string, string> = {
  signature_invalid: 'Signature verification failed. Verify the webhook secret in GitHub matches the one shown in TinyOps settings.',
  signature_missing: 'No signature header was included. Ensure you entered the webhook secret when configuring the webhook in GitHub.',
  rate_limited: 'You are sending more than 120 webhooks per minute. GitHub will automatically retry this delivery.',
  throttled_degraded: 'This delivery was temporarily slowed during a brief system adjustment. No action needed — GitHub automatically retries with the Retry-After header, and your policy check will be processed when the retry arrives (usually within 30 seconds).',
  payload_too_large: 'The webhook payload exceeded the 256KB limit.',
  decryption_error: 'Internal configuration error. Contact your TinyOps administrator.',
  evaluation_failed: 'Policy check failed after 3 retries. This usually means your GitHub integration needs attention. Check your GitHub connection and verify repository permissions.',
  queue_failed: 'Could not queue the policy check. This usually resolves within minutes. The check will be attempted on the next webhook.',
  duplicate: 'This webhook was already processed. Duplicate detection prevented it from running twice.',
};

type BadgeVariant = 'default' | 'accent' | 'success' | 'warning' | 'danger';

const EVAL_STATUS_CONFIG: Record<string, { label: string; variant: BadgeVariant; active?: boolean }> = {
  pending: { label: 'Queued', variant: 'default' },
  evaluating: { label: 'Checking', variant: 'accent', active: true },
  retrying: { label: 'Retrying', variant: 'warning', active: true },
  evaluated: { label: 'Checked', variant: 'success' },
  evaluation_failed: { label: 'Check Failed', variant: 'danger' },
  queue_failed: { label: 'Queue Failed', variant: 'danger' },
};

const EVAL_COLOR_MAP: Record<string, string> = {
  pending: 'bg-content-tertiary',
  evaluating: 'bg-accent',
  retrying: 'bg-warning',
  evaluated: 'bg-success',
  evaluation_failed: 'bg-danger',
  queue_failed: 'bg-danger',
};

function relativeTime(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function KpiCard({ label, value, trend }: { label: string; value: string | number; trend?: number }) {
  return (
    <div className="rounded-xl border border-edge bg-surface-secondary/30 p-4" aria-label={`${label}: ${value}`}>
      <p className="text-2xs font-medium text-content-tertiary uppercase tracking-wider mb-1">{label}</p>
      <div className="flex items-baseline gap-2">
        <span className="text-xl font-semibold text-content-primary">{value}</span>
        {trend !== undefined && trend !== 0 && (
          <span className={cn('flex items-center gap-0.5 text-2xs font-medium', trend > 0 ? 'text-success' : 'text-danger')}>
            {trend > 0 ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}
            {Math.abs(trend)}%
          </span>
        )}
      </div>
      <p className="text-2xs text-content-tertiary mt-0.5">vs last week</p>
    </div>
  );
}

function ReCheckButton({ repo, prNumber }: { repo: string; prNumber: number }) {
  const [state, setState] = useState<'idle' | 'retrying' | 'done'>('idle');

  const handleRetry = async () => {
    setState('retrying');
    try {
      await apiClient.reEvaluatePolicies(repo, prNumber);
      toast.success("Re-check queued. You'll see status updates in a few seconds.");
      setState('done');
      setTimeout(() => setState('idle'), 3000);
    } catch (err) {
      showErrorToast(err);
      setState('idle');
    }
  };

  return (
    <Button variant="secondary" size="sm" onClick={handleRetry} disabled={state !== 'idle'}>
      {state === 'retrying' && <Loader2 className="h-3 w-3 animate-spin mr-1" />}
      {state === 'retrying' ? 'Retrying...' : state === 'done' ? 'Queued' : 'Re-check'}
    </Button>
  );
}

export function PolicyWebhookActivity() {
  const [stats, setStats] = useState<PolicyWebhookDeliveryStats | null>(null);
  const [deliveries, setDeliveries] = useState<PolicyWebhookDelivery[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [offset, setOffset] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [hasNew, setHasNew] = useState(false);
  const latestRef = useRef<string | null>(null);

  useRateLimitWarning(total > 0);
  const systemHealth = useSystemHealth();
  const isHealthy = systemHealth.data?.policyRateLimiter === 'redis';
  const hasThrottledEntries = deliveries.some(d => d.status === 'throttled_degraded');
  const lastThrottled = hasThrottledEntries
    ? deliveries.find(d => d.status === 'throttled_degraded')?.receivedAt
    : null;

  useEffect(() => {
    Promise.all([
      apiClient.getPolicyWebhookDeliveryStats(),
      apiClient.getPolicyWebhookDeliveries(20, 0),
    ])
      .then(([s, d]) => {
        setStats(s);
        setDeliveries(d.data);
        setTotal(d.total);
        if (d.data[0]) latestRef.current = d.data[0].receivedAt;
      })
      .catch((err) => { logger.error('Failed to load webhook activity', { err }); })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const interval = setInterval(async () => {
      try {
        const res = await apiClient.getPolicyWebhookLastDelivery();
        if (res.receivedAt && latestRef.current && res.receivedAt > latestRef.current) {
          setHasNew(true);
        }
      } catch { /* intentional: polling retries on next interval */ }
    }, 10_000);
    return () => clearInterval(interval);
  }, []);

  const fetchDeliveries = async (evalStatusParam?: string) => {
    const d = await apiClient.getPolicyWebhookDeliveries(20, 0, evalStatusParam);
    setDeliveries(d.data);
    setTotal(d.total);
    setOffset(0);
    setHasNew(false);
    if (d.data[0]) latestRef.current = d.data[0].receivedAt;
  };

  const refresh = () => fetchDeliveries(statusFilter === 'evaluation_failed' ? 'evaluation_failed' : undefined);

  const loadMore = async () => {
    const newOffset = offset + 20;
    const evalStatusParam = statusFilter === 'evaluation_failed' ? 'evaluation_failed' : undefined;
    const d = await apiClient.getPolicyWebhookDeliveries(20, newOffset, evalStatusParam);
    setDeliveries((prev) => [...prev, ...d.data]);
    setOffset(newOffset);
  };

  const handleFilterChange = (value: string) => {
    setStatusFilter(value);
    if (value === 'evaluation_failed') {
      fetchDeliveries('evaluation_failed');
    } else {
      fetchDeliveries();
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-16" />)}
        </div>
        {[1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="flex items-center gap-4 p-4">
            <Skeleton className="h-4 w-8" />
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-4 w-24 ml-auto" />
          </div>
        ))}
      </div>
    );
  }

  const filtered = statusFilter === 'all'
    ? deliveries
    : statusFilter === 'evaluation_failed'
      ? deliveries.filter((d) => d.evalStatus === 'evaluation_failed')
      : deliveries.filter((d) => d.status === statusFilter);

  const isEmpty = total === 0;

  return (
    <div className="space-y-6">
      <DegradedModeBanner />
      {isHealthy && hasThrottledEntries && lastThrottled && (
        <div className="rounded-lg border border-status-success/20 bg-status-success-subtle px-4 py-2.5">
          <p className="text-xs text-content-secondary">
            System briefly used backup rate limiting {relativeTime(lastThrottled)}. All retries were processed successfully.
          </p>
        </div>
      )}
      <div className="flex items-center justify-end -mb-4">
        <a
          href="/help/rate-limiter#policy-webhooks"
          className="inline-flex items-center gap-1 text-2xs text-content-tertiary hover:text-content-secondary transition-colors focus:outline-none focus:ring-2 focus:ring-accent rounded"
          aria-label="Help: policy webhook rate limiting"
        >
          <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="sr-only">Help: policy webhook rate limiting</span>
        </a>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard label="Deliveries" value={stats?.total ?? 0} />
        <KpiCard
          label="Success Rate"
          value={stats && stats.total > 0 ? `${Math.round((stats.successful / stats.total) * 100)}%` : '0%'}
        />
        <KpiCard label="Failed" value={stats?.failed ?? 0} />
        {stats && stats.evalFailedCount > 0 ? (
          <KpiCard label="Check Health" value={`${stats.evalSuccessRate}%`} />
        ) : (
          <KpiCard label="Avg Time" value={stats?.avgResponseMs ? `${stats.avgResponseMs}ms` : '-'} />
        )}
      </div>

      <PolicyRateLimitGauge />

      {isEmpty ? (
        <div className="rounded-xl border border-dashed border-edge bg-surface-secondary/30 p-10 text-center">
          <p className="text-sm text-content-primary mb-1">No deliveries yet.</p>
          <p className="text-xs text-content-tertiary">
            When GitHub sends webhook events for your pull requests, they will appear here.
            Ping events from the setup wizard are also logged here.
          </p>
          <p className="text-2xs text-content-tertiary mt-3">
            Policy webhooks are rate-limited to 120 per minute. In rare cases, you may see temporary throttling during system maintenance — GitHub handles this automatically.{' '}
            <a href="/help/rate-limiter#policy-webhooks" className="text-accent hover:underline">Learn more</a>
          </p>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-3">
            <select
              value={statusFilter}
              onChange={(e) => handleFilterChange(e.target.value)}
              aria-label="Filter deliveries by status"
              className="h-8 px-2 rounded-lg bg-surface-secondary border border-edge text-xs text-content-secondary focus:outline-none focus:ring-2 focus:ring-accent"
            >
              <option value="all">All</option>
              <optgroup label="Receipt">
                <option value="accepted">Accepted</option>
                <option value="rejected">Rejected</option>
                <option value="rate_limited">Rate Limited</option>
                <option value="throttled_degraded">Throttled (System)</option>
                <option value="duplicate">Duplicate</option>
              </optgroup>
              <optgroup label="Check">
                <option value="evaluation_failed">Check Failed</option>
              </optgroup>
            </select>
            {statusFilter === 'rate_limited' && deliveries.some(d => d.status === 'throttled_degraded') && (
              <span className="text-2xs text-content-tertiary">
                System-throttled entries appear under &quot;Throttled (System)&quot; in the filter.
              </span>
            )}
          </div>

          {hasNew && (
            <button
              onClick={refresh}
              className="flex items-center gap-1.5 text-xs text-accent hover:underline"
            >
              <RefreshCw className="h-3 w-3" />
              New deliveries available
            </button>
          )}

          <div className="rounded-xl border border-edge overflow-hidden">
            {filtered.map((d) => (
              <div key={d.id} className="border-b border-edge/50 last:border-0">
                <button
                  onClick={() => setExpandedId(expandedId === d.id ? null : d.id)}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-xs hover:bg-surface-secondary/30 transition-colors text-left"
                >
                  <Tooltip content={`Receipt: ${d.status}${d.evalStatus ? ` · Check: ${EVAL_STATUS_CONFIG[d.evalStatus]?.label ?? d.evalStatus}` : ''}`}>
                    <span className="inline-flex items-center gap-1 shrink-0 cursor-help" aria-label={`Receipt: ${d.status}, Check: ${d.evalStatus ?? 'n/a'}`}>
                      <span className={cn('h-2 w-2 rounded-full', STATUS_COLORS[d.statusCode] ?? 'bg-content-tertiary')} />
                      <span className="h-px w-2 bg-edge" />
                      <span className={cn(
                        'h-2 w-2 rounded-full',
                        d.evalStatus ? EVAL_COLOR_MAP[d.evalStatus] ?? 'bg-content-tertiary' : 'bg-surface-tertiary',
                        d.evalStatus && EVAL_STATUS_CONFIG[d.evalStatus]?.active && 'motion-safe:animate-pulse',
                      )} />
                    </span>
                  </Tooltip>
                  <span className="text-content-secondary font-mono w-8">{d.statusCode}</span>
                  <span className="text-content-primary truncate">{d.event}{d.action ? `.${d.action}` : ''}</span>
                  {d.repo && <span className="text-content-tertiary truncate hidden md:inline">{d.repo}</span>}
                  {d.prNumber && <span className="text-content-tertiary hidden md:inline">#{d.prNumber}</span>}
                  {d.evalStatus && EVAL_STATUS_CONFIG[d.evalStatus] && (
                    <Badge variant={EVAL_STATUS_CONFIG[d.evalStatus].variant} size="sm" className="shrink-0 hidden sm:inline-flex">
                      {EVAL_STATUS_CONFIG[d.evalStatus].label}
                    </Badge>
                  )}
                  <span className="text-content-tertiary ml-auto shrink-0">{relativeTime(d.receivedAt)}</span>
                  {expandedId === d.id ? <ChevronDown className="h-3.5 w-3.5 text-content-tertiary shrink-0" aria-hidden="true" /> : <ChevronRight className="h-3.5 w-3.5 text-content-tertiary shrink-0" aria-hidden="true" />}
                </button>
                <AnimatePresence>
                  {expandedId === d.id && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.2 }}
                      className="overflow-hidden"
                    >
                      <div className="px-4 pb-3 pt-1 space-y-2 text-xs border-t border-edge/30">
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <span className="text-content-tertiary">Signature: </span>
                            <span className="text-content-secondary">{d.signatureValid ?? 'n/a'}</span>
                          </div>
                          <div>
                            <span className="text-content-tertiary">Delivery ID: </span>
                            <span className="text-content-secondary font-mono">{d.deliveryId?.slice(0, 12) ?? 'n/a'}</span>
                          </div>
                          {d.sourceIp && (
                            <div>
                              <span className="text-content-tertiary">Source: </span>
                              <span className="text-content-secondary">{d.sourceIp.split('.').slice(0, 2).join('.')}.*.*</span>
                            </div>
                          )}
                        </div>
                        {d.rejectReason && REJECT_HELP[d.rejectReason] && (
                          <div className="rounded-lg bg-warning/5 border border-warning/20 p-2.5">
                            <p className="text-xs text-content-secondary">
                              {REJECT_HELP[d.rejectReason]}
                              {(d.rejectReason === 'rate_limited' || d.rejectReason === 'throttled_degraded') && (
                                <> <a href="/help/rate-limiter#policy-webhooks" className="text-accent hover:underline">Learn more</a></>
                              )}
                            </p>
                          </div>
                        )}
                        {(d.status === 'rate_limited' || d.status === 'throttled_degraded') && (
                          <div className="rounded-lg bg-surface-primary border border-edge px-3 py-2 mt-1">
                            <p className="text-xs text-content-secondary">
                              GitHub was told to retry after <span className="font-mono text-content-primary">{d.responseRetryAfter ?? 30}s</span>.
                              {d.status === 'throttled_degraded'
                                ? ' This was a temporary system adjustment — no action needed.'
                                : ' You are sending more than 120 webhooks per minute.'}
                            </p>
                            <details className="mt-2">
                              <summary className="text-2xs text-content-tertiary cursor-pointer hover:text-content-secondary focus:outline-none focus:text-accent focus:underline">
                                Show technical details
                              </summary>
                              <div className="mt-1 space-y-1 font-mono text-2xs text-content-tertiary">
                                <div>Retry-After: {d.responseRetryAfter ?? 30}</div>
                                <div>X-RateLimit-Remaining: {d.responseRateLimitRemaining ?? 0}</div>
                              </div>
                            </details>
                          </div>
                        )}
                        {d.evalStatus && REJECT_HELP[d.evalStatus] && (
                          <div className="rounded-lg bg-danger/5 border border-danger/20 p-2.5">
                            <p className="text-xs text-content-secondary">{REJECT_HELP[d.evalStatus]}</p>
                          </div>
                        )}
                        {d.evalRetryHistory && d.evalRetryHistory.length > 0 && (
                          <div className="pt-2 border-t border-edge/30">
                            <p className="text-2xs text-content-tertiary mb-2">Check Timeline</p>
                            <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-0" role="list" aria-label="Check attempt timeline">
                              {d.evalRetryHistory.map((attempt: EvaluationAttempt, i: number) => (
                                <div key={i} className="flex items-center gap-2 sm:gap-0" role="listitem">
                                  <div className="flex flex-col items-center">
                                    <div className={cn(
                                      'h-6 w-6 rounded-full flex items-center justify-center',
                                      attempt.status === 'failed' ? 'bg-danger/10 text-danger' : 'bg-success/10 text-success',
                                    )}>
                                      {attempt.status === 'failed' ? <X className="h-3 w-3" /> : <Check className="h-3 w-3" />}
                                    </div>
                                    <span className="text-2xs text-content-tertiary mt-1">
                                      {attempt.durationMs ? `${attempt.durationMs}ms` : '...'}
                                    </span>
                                  </div>
                                  <span className="text-2xs text-content-tertiary sm:hidden">
                                    Attempt {attempt.attempt}: {attempt.status}{attempt.error ? ` - ${attempt.error}` : ''}
                                  </span>
                                  {i < d.evalRetryHistory!.length - 1 && (
                                    <div className="hidden sm:block h-px w-8 bg-edge mx-1 relative">
                                      <span className="absolute -top-4 left-1/2 -translate-x-1/2 text-2xs text-content-tertiary whitespace-nowrap">
                                        {attempt.backoffMs ? `${(attempt.backoffMs / 1000).toFixed(0)}s` : ''}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                            {d.evalLastError && (
                              <div className="mt-2 rounded-lg bg-danger/5 border border-danger/20 px-3 py-2">
                                <p className="text-2xs text-danger">{d.evalLastError}</p>
                              </div>
                            )}
                          </div>
                        )}
                        {d.evalStatus === 'evaluation_failed' && d.repo && d.prNumber && (
                          <ReCheckButton repo={d.repo} prNumber={d.prNumber} />
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            ))}
          </div>

          {deliveries.length < total && (
            <div className="text-center">
              <Button variant="ghost" size="sm" onClick={loadMore}>
                Show more
              </Button>
            </div>
          )}

          <p className="text-2xs text-content-tertiary text-center">
            Delivery history is retained for 30 days.
          </p>
        </>
      )}
    </div>
  );
}
