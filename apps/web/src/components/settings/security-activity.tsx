'use client';

import { useState, useEffect, useCallback } from 'react';
import { ShieldAlert, AlertTriangle, Info, Loader2 } from 'lucide-react';
import {
  SECURITY_EVENT_LABELS,
  SECURITY_EVENT_SEVERITY,
  SECURITY_EVENT_GUIDANCE,
  SECURITY_EVENT_SOURCE_LABELS,
} from '@tinyops/shared';
import { env } from '@/env';
import { getSession } from 'next-auth/react';

interface SecurityEvent {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string | null;
}

const SEVERITY_CONFIG = {
  blocked: { Icon: ShieldAlert, color: 'text-red-500', bg: 'bg-red-500/10', border: 'border-red-500/20' },
  warning: { Icon: AlertTriangle, color: 'text-amber-500', bg: 'bg-amber-500/10', border: 'border-amber-500/20' },
  info: { Icon: Info, color: 'text-blue-500', bg: 'bg-blue-500/10', border: 'border-blue-500/20' },
} as const;

const PERIOD_OPTIONS = [
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
];

function formatRelativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function SecurityActivity() {
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [period, setPeriod] = useState('30d');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const fetchEvents = useCallback(async (append = false, beforeCursor?: string) => {
    if (append) setLoadingMore(true); else setLoading(true);
    try {
      const session = await getSession();
      const params = new URLSearchParams({ period, limit: '20' });
      if (beforeCursor) params.set('before', beforeCursor);
      const res = await fetch(`${env.NEXT_PUBLIC_API_URL}/api/auth/account/security-events?${params}`, {
        headers: {
          'Content-Type': 'application/json',
          ...(session?.accessToken ? { Authorization: `Bearer ${session.accessToken}` } : {}),
        },
      });
      if (!res.ok) throw new Error();
      const data: { events: SecurityEvent[]; hasMore: boolean } = await res.json();
      setEvents((prev) => append ? [...prev, ...data.events] : data.events);
      setHasMore(data.hasMore);
    } catch {
      // Silently fail — empty state shown
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [period]);

  useEffect(() => {
    setEvents([]);
    fetchEvents();
  }, [fetchEvents]);

  const loadMore = () => {
    const lastEvent = events[events.length - 1];
    if (lastEvent?.createdAt) {
      fetchEvents(true, lastEvent.createdAt);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-5 w-5 animate-spin text-content-tertiary" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-content-primary">Security Activity</h3>
        <select
          value={period}
          onChange={(e) => setPeriod(e.target.value)}
          className="h-8 rounded-md border border-edge bg-surface-primary px-2 text-xs text-content-primary focus:outline-none focus:ring-2 focus:ring-accent/30"
        >
          {PERIOD_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>
      </div>

      {events.length === 0 ? (
        <div className="text-center py-8 text-sm text-content-tertiary">
          {period === '90d'
            ? 'No security activity to show.'
            : 'No events in this period. Try a longer time range.'}
        </div>
      ) : (
        <div className="space-y-2">
          {events.map((event) => {
            const severity = SECURITY_EVENT_SEVERITY[event.action] ?? 'info';
            const config = SEVERITY_CONFIG[severity];
            const { Icon } = config;
            const source = (event.metadata?.source as string) ?? 'authenticated';

            return (
              <div
                key={event.id}
                className={`rounded-lg border p-3 ${config.border} ${config.bg}`}
              >
                <div className="flex items-start gap-3">
                  <div className={`mt-0.5 ${config.color}`}>
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-content-primary truncate">
                        {SECURITY_EVENT_LABELS[event.action] ?? event.action}
                      </span>
                      {event.createdAt && (
                        <time
                          className="text-2xs text-content-tertiary whitespace-nowrap"
                          dateTime={event.createdAt}
                          title={new Date(event.createdAt).toLocaleString()}
                        >
                          {formatRelativeTime(event.createdAt)}
                        </time>
                      )}
                    </div>
                    <p className="text-xs text-content-tertiary mt-0.5">
                      Via {SECURITY_EVENT_SOURCE_LABELS[source] ?? source}
                    </p>
                    {expandedId === event.id && (
                      <p className="text-xs text-content-secondary mt-1.5">
                        {SECURITY_EVENT_GUIDANCE[event.action] ?? 'No additional information.'}
                      </p>
                    )}
                    <button
                      onClick={() => setExpandedId(expandedId === event.id ? null : event.id)}
                      className="text-2xs text-accent mt-1 hover:underline"
                    >
                      {expandedId === event.id ? 'Hide' : 'What does this mean?'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {hasMore && (
        <button
          onClick={loadMore}
          disabled={loadingMore}
          className="w-full py-2 rounded-lg border border-edge text-sm text-content-secondary hover:text-content-primary hover:bg-surface-secondary transition-colors disabled:opacity-50"
        >
          {loadingMore ? 'Loading...' : 'Load more'}
        </button>
      )}

      <p className="text-2xs text-content-tertiary mt-4">
        Security events are retained for 90 days.
      </p>
    </div>
  );
}
