'use client';

import { useState, useEffect, useCallback } from 'react';
import { ArrowUp, ArrowDown, AlertTriangle, CreditCard, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { cn } from '@/lib/utils';
import { formatRelative } from '@/lib/format-time';

interface BillingEvent {
  id: number;
  eventType: string;
  description: string;
  createdAt: string;
}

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

export function BillingActivityLog() {
  const [events, setEvents] = useState<BillingEvent[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<number | undefined>();
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(false);
  const [syncing, setSyncing] = useState(false);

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
        setSyncResult("Your billing is up to date. Contact support if something still looks wrong.");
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
      <section className="space-y-1" id="billing-activity">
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
      <section className="space-y-1" id="billing-activity">
        <h3 className="text-xs font-medium text-content-tertiary mb-3">Recent Activity</h3>
        <div className="text-center py-4">
          <p className="text-xs text-content-tertiary mb-2">Couldn&apos;t load billing activity</p>
          <Button variant="ghost" size="sm" onClick={() => fetchEvents()}>Try again</Button>
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-1" id="billing-activity">
      <h3 className="text-xs font-medium text-content-tertiary mb-3">Recent Activity</h3>

      {events.length === 0 ? (
        <p className="text-xs text-content-tertiary py-4 text-center">
          No billing activity yet. Events will appear here as your subscription changes.
        </p>
      ) : (
        <div className="relative pl-6" role="list">
          <div className="absolute left-[7px] top-2 bottom-2 w-px bg-edge" />

          {events.map((event) => (
            <div key={event.id} className="relative flex gap-3 pb-4" role="listitem">
              <div className={cn(
                'absolute left-[-17px] top-1.5 h-[9px] w-[9px] rounded-full border-2 border-surface-primary',
                dotColor(event.eventType),
              )} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <EventIcon type={event.eventType} className="h-3.5 w-3.5 text-content-tertiary hidden sm:block" />
                  <span className="text-xs text-content-secondary">{event.description}</span>
                </div>
                <time
                  dateTime={event.createdAt}
                  className="text-2xs text-content-tertiary"
                >
                  {formatRelative(event.createdAt)}
                </time>
              </div>
            </div>
          ))}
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
