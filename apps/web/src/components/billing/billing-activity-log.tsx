'use client';

import { useState, useEffect, useCallback, useMemo, useId } from 'react';
import { ArrowUp, ArrowDown, AlertTriangle, CreditCard, RefreshCw, Copy, Check, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tooltip } from '@/components/ui/tooltip';
import { Skeleton } from '@/components/ui/skeleton';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { cn } from '@/lib/utils';
import { formatRelative } from '@/lib/format-time';
import { usePermissions } from '@/hooks/use-permissions';
import { detectDuplicates, type BillingEvent } from '@/lib/detect-duplicates';

const HIGH_SEVERITY_TYPES = new Set(['subscription.deleted', 'payment.failed']);

function EventIcon({ type, className }: { type: string; className?: string }) {
  switch (type) {
    case 'checkout.completed':
    case 'subscription.updated':
      return <ArrowUp className={className} />;
    case 'subscription.deleted':
      return <ArrowDown className={className} />;
    case 'payment.failed':
      return <AlertTriangle className={className} />;
    case 'payment.succeeded':
      return <CreditCard className={className} />;
    default:
      return <RefreshCw className={className} />;
  }
}

function dotColor(type: string): string {
  switch (type) {
    case 'checkout.completed':
    case 'subscription.updated':
    case 'payment.succeeded':
      return 'bg-success';
    case 'payment.failed':
    case 'subscription.deleted':
      return 'bg-warning';
    default:
      return 'bg-content-tertiary';
  }
}

function DuplicateBadge({ count, expanded, onClick }: { count: number; expanded: boolean; onClick: () => void }) {
  const tooltipId = useId();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={expanded}
      aria-describedby={tooltipId}
      aria-label={`${count + 1} occurrences, click to ${expanded ? 'collapse' : 'expand'} details`}
      className="relative group/tooltip ml-auto min-h-[44px] min-w-[44px] flex items-center justify-center focus-visible:ring-1 focus-visible:ring-accent rounded"
    >
      <Badge variant="default" size="sm" className="cursor-pointer hover:bg-bg-raised/80 motion-safe:transition-colors">
        <span>{count + 1}x</span>
        <ChevronDown className={cn("h-2.5 w-2.5 motion-safe:transition-transform motion-safe:duration-200", expanded && "rotate-180")} />
      </Badge>
      <span
        id={tooltipId}
        role="tooltip"
        className="pointer-events-none absolute bottom-full mb-2 left-1/2 -translate-x-1/2 rounded-lg bg-surface-elevated border border-edge px-2.5 py-1.5 text-2xs text-content-secondary opacity-0 group-hover/tooltip:opacity-100 group-focus-within/tooltip:opacity-100 motion-safe:transition-opacity duration-150 max-w-[320px] whitespace-normal shadow-lg break-words z-[var(--z-tooltip)]"
      >
        Received {count + 1} times due to payment provider retries. Your billing was not affected. Click for details.
      </span>
    </button>
  );
}

function ExpandedDuplicates({ duplicates, isAdmin }: { duplicates: BillingEvent[]; isAdmin: boolean }) {
  return (
    <div className="ml-4 mt-1.5 space-y-1.5 bg-bg-raised/30 rounded-md px-2.5 py-2">
      {duplicates.map((dup, index) => (
        <div
          key={dup.id}
          className="flex items-center gap-2 text-2xs text-content-tertiary motion-safe:animate-fade-in"
          style={{ animationDelay: `${Math.min(index * 50, 200)}ms` }}
        >
          <time dateTime={dup.createdAt} className="tabular-nums font-mono min-w-[5rem]">
            {formatRelative(dup.createdAt)}
          </time>
          <Tooltip content="Webhook retry. No duplicate charge was created.">
            <Badge variant="outline" size="sm">retry</Badge>
          </Tooltip>
          {isAdmin && dup.stripeEventId && (
            <CopyableEventId eventId={dup.stripeEventId} />
          )}
        </div>
      ))}
    </div>
  );
}

function CopyableEventId({ eventId }: { eventId: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(eventId);
      setState('copied');
      setTimeout(() => setState('idle'), 2000);
    } catch {
      setState('failed');
      setTimeout(() => setState('idle'), 3000);
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="flex items-center gap-1 font-mono text-2xs text-content-tertiary hover:text-content-secondary motion-safe:transition-colors"
      aria-label={state === 'failed' ? 'Select and copy manually' : 'Copy Stripe event ID'}
      title={state === 'failed' ? 'Select and copy manually' : 'Copy Stripe event ID'}
    >
      <span className={cn("truncate max-w-[120px]", state === 'failed' && "select-all underline")}>{eventId}</span>
      {state === 'copied' && <Check className="h-3 w-3 text-success" />}
      {state === 'idle' && <Copy className="h-3 w-3" />}
      {state === 'failed' && <span className="text-warning text-2xs">select & copy</span>}
    </button>
  );
}

function DuplicateReassurance({ count }: { count: number }) {
  return (
    <p className="text-2xs text-content-tertiary mt-1 bg-bg-raised/50 rounded px-2 py-1">
      This event was received {count + 1} times due to a payment provider retry. Your billing state is correct.{' '}
      <a href="#billing-status" className="text-accent-text hover:underline">View current plan</a>
    </p>
  );
}

export function BillingActivityLog() {
  const [events, setEvents] = useState<BillingEvent[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<number | undefined>();
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Set<number>>(new Set());

  const { canManageBilling } = usePermissions();
  const groups = useMemo(() => detectDuplicates(events), [events]);
  const hasDuplicates = groups.some(g => g.duplicates.length > 0);

  const toggleGroup = (primaryId: number) => {
    setExpandedGroups(prev => {
      const next = new Set(prev);
      if (next.has(primaryId)) next.delete(primaryId);
      else next.add(primaryId);
      return next;
    });
  };

  const fetchEvents = useCallback(async (cursor?: number) => {
    try {
      const res = await apiClient.getBillingEvents(cursor);
      if (cursor) {
        setEvents(prev => [...prev, ...res.events]);
      } else {
        setEvents(res.events);
      }
      setHasMore(res.hasMore);
      setNextCursor(res.nextCursor);
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    fetchEvents().finally(() => setLoading(false));
  }, [fetchEvents]);

  const loadMore = async () => {
    if (!nextCursor) return;
    setLoadingMore(true);
    await fetchEvents(nextCursor);
    setLoadingMore(false);
  };

  const [syncResult, setSyncResult] = useState<string | null>(null);

  const handleSync = async () => {
    setSyncing(true);
    setSyncResult(null);
    try {
      const res = await apiClient.syncBillingWithStripe();
      if (res.changes.length > 0) {
        setSyncResult(`Synced ${res.changes.length} change${res.changes.length > 1 ? 's' : ''} from Stripe`);
        await fetchEvents();
      } else {
        setSyncResult('Your billing is up to date');
      }
      setTimeout(() => setSyncResult(null), 5000);
    } catch (e) {
      showErrorToast(e);
    } finally {
      setSyncing(false);
    }
  };

  if (loading) {
    return (
      <section className="space-y-1">
        <h3 className="text-xs font-medium text-content-tertiary mb-3">Recent Activity</h3>
        <div className="space-y-3 pl-6">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="flex gap-3">
              <Skeleton className="h-3 w-3 rounded-full shrink-0 mt-1" />
              <div className="space-y-1.5 flex-1">
                <Skeleton className="h-3.5 w-3/4" />
                <Skeleton className="h-3 w-1/4" />
              </div>
            </div>
          ))}
        </div>
      </section>
    );
  }

  if (error) {
    return (
      <section className="space-y-1">
        <h3 className="text-xs font-medium text-content-tertiary mb-3">Recent Activity</h3>
        <div className="text-center py-4">
          <p className="text-xs text-content-tertiary mb-2">Couldn&apos;t load billing activity</p>
          <Button variant="ghost" size="sm" onClick={() => fetchEvents()}>Try again</Button>
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-1">
      <h3 className="text-xs font-medium text-content-tertiary mb-3 flex items-center gap-2">
        Recent Activity
        {hasDuplicates && (
          <>
            <button
              type="button"
              aria-label="Billing health: retries detected"
              className="relative group/tooltip hidden sm:inline-flex focus:outline-none focus-visible:ring-1 focus-visible:ring-accent rounded-full p-1"
            >
              <span className="h-2 w-2 rounded-full bg-warning block" />
              <span
                role="tooltip"
                className="pointer-events-none absolute bottom-full mb-2 left-1/2 -translate-x-1/2 rounded-lg bg-surface-elevated border border-edge px-2.5 py-1.5 text-2xs text-content-secondary opacity-0 group-hover/tooltip:opacity-100 group-focus-within/tooltip:opacity-100 motion-safe:transition-opacity duration-150 max-w-[280px] whitespace-normal shadow-lg z-[var(--z-tooltip)]"
              >
                Some events were retried due to webhook delivery. Your billing state is correct.
              </span>
            </button>
            <Badge variant="warning" size="sm" className="sm:hidden">retries detected</Badge>
          </>
        )}
      </h3>

      {events.length === 0 ? (
        <p className="text-xs text-content-tertiary py-4 text-center">
          No billing activity yet. Events will appear here as your subscription changes.
        </p>
      ) : (
        <div className="relative pl-6" role="list">
          <div className="absolute left-[7px] top-2 bottom-2 w-px bg-edge" />

          {groups.map((group) => {
            const hasDups = group.duplicates.length > 0;
            const isExpanded = expandedGroups.has(group.primary.id);
            const isHighSeverity = HIGH_SEVERITY_TYPES.has(group.primary.eventType);

            return (
              <div key={group.primary.id} className="relative flex flex-col pb-4" role="listitem">
                <div className="flex gap-3">
                  <div className={cn(
                    'absolute left-[-17px] top-1.5 h-[9px] w-[9px] rounded-full border-2 border-surface-primary',
                    dotColor(group.primary.eventType),
                  )} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <EventIcon type={group.primary.eventType} className="h-3.5 w-3.5 text-content-tertiary hidden sm:block" />
                      <span className="text-xs text-content-secondary">{group.primary.description}</span>
                      {hasDups && (
                        <DuplicateBadge count={group.duplicates.length} expanded={isExpanded} onClick={() => toggleGroup(group.primary.id)} />
                      )}
                    </div>
                    <time dateTime={group.primary.createdAt} className="text-2xs text-content-tertiary">
                      {formatRelative(group.primary.createdAt)}
                    </time>
                    {hasDups && isHighSeverity && (
                      <DuplicateReassurance count={group.duplicates.length} />
                    )}
                  </div>
                </div>
                {hasDups && (
                  <>
                    <div className={cn(
                      "grid motion-safe:transition-[grid-template-rows] motion-safe:duration-200 motion-safe:ease-in-out",
                      isExpanded ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
                    )}>
                      <div className="overflow-hidden" aria-hidden="true">
                        <ExpandedDuplicates duplicates={group.duplicates} isAdmin={canManageBilling} />
                      </div>
                    </div>
                    <div className="sr-only" aria-live="polite">
                      {isExpanded && `${group.duplicates.length} duplicate entries from webhook retries`}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="flex items-center gap-2 pt-1">
        {hasMore && (
          <Button variant="ghost" size="sm" onClick={loadMore} disabled={loadingMore} className="text-2xs">
            {loadingMore ? 'Loading...' : 'Load more'}
          </Button>
        )}
        <div className="flex items-center gap-2 ml-auto">
          {syncResult && (
            <span className="text-2xs text-success">{syncResult}</span>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={handleSync}
            disabled={syncing}
            className="text-2xs text-content-tertiary"
          >
            <RefreshCw className={cn('h-3 w-3 mr-1', syncing && 'animate-spin')} />
            Sync with Stripe
          </Button>
        </div>
      </div>
    </section>
  );
}
