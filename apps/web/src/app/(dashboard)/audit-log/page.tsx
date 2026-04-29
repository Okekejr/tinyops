'use client';

import { Suspense, useState, useEffect, useCallback } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { History, Download, AlertCircle, RefreshCw } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { formatErrorForUser } from '@/lib/format-error';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { PageTransition, StaggerList, StaggerItem } from '@/components/ui/motion';
import { AuditEventRow } from '@/components/audit/audit-event-row';
import { AuditFilters } from '@/components/audit/audit-filters';
import { AuditHealthCard } from '@/components/audit/audit-health-card';
import { usePermissions } from '@/hooks/use-permissions';
import type { AuditEvent } from '@tinyops/shared';

function getDateLabel(value: Date | string | null): string {
  if (!value) return 'Unknown';
  const d = new Date(value);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today.getTime() - 86400000);
  const eventDate = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  if (eventDate.getTime() === today.getTime()) return 'Today';
  if (eventDate.getTime() === yesterday.getTime()) return 'Yesterday';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function getDateRange(range: string): { from?: string; to?: string } {
  if (range === 'all') return {};
  const days = range === '7d' ? 7 : range === '30d' ? 30 : 90;
  const from = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  return { from };
}

function AuditLogRouter() {
  const searchParams = useSearchParams();
  const tab = searchParams.get('tab');
  if (tab === 'failed') return <FailedEventsView />;
  return <AuditLogContent />;
}

export default function AuditLogPage() {
  return (
    <Suspense fallback={null}>
      <AuditLogRouter />
    </Suspense>
  );
}

function FailedEventsView() {
  const [events, setEvents] = useState<Array<{
    id: string; orgId: string; payload: Record<string, unknown>;
    errorMessage: string; errorStack: string | null; createdAt: string;
  }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  const fetchEvents = useCallback(() => {
    setLoading(true);
    setError(null);
    apiClient.getFailedAuditEvents()
      .then(setEvents)
      .catch((e) => setError(formatErrorForUser(e)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchEvents();
  }, [fetchEvents]);

  return (
    <PageTransition>
      <div className="flex items-center justify-between mb-2">
        <div>
          <h2 className="text-xl font-semibold text-content-primary tracking-tight">Failed Audit Events</h2>
          <p className="text-sm text-content-tertiary mt-1">Events that failed to record after all retry attempts</p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => router.push('/audit-log')}>
          Back to Audit Log
        </Button>
      </div>

      <div className="mb-6">
        <AuditHealthCard />
      </div>

      {loading && (
        <div className="rounded-xl border border-edge">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 px-5 py-3 border-b border-edge last:border-0">
              <Skeleton className="h-3.5 w-32" />
              <Skeleton className="h-3.5 w-48" />
              <Skeleton className="h-3 w-24 ml-auto" />
            </div>
          ))}
        </div>
      )}

      {!loading && error && (
        <div className="flex flex-col items-center gap-3 py-12">
          <AlertCircle className="h-6 w-6 text-danger" />
          <p className="text-sm text-content-tertiary">{error}</p>
          <Button variant="ghost" size="sm" onClick={fetchEvents}>
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </Button>
        </div>
      )}

      {!loading && !error && events.length === 0 && (
        <div className="flex flex-col items-center gap-3 py-16">
          <History className="h-8 w-8 text-content-tertiary" />
          <p className="text-sm text-content-tertiary">No failed events recorded.</p>
        </div>
      )}

      {!loading && !error && events.length > 0 && (
        <div className="rounded-xl border border-edge divide-y divide-edge">
          {events.map((event) => (
            <div key={event.id} className="px-5 py-3 flex items-start gap-4">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-xs font-medium text-content-primary">
                    {(event.payload as { action?: string })?.action ?? 'Unknown action'}
                  </span>
                  <span className="text-2xs text-danger bg-danger/10 px-1.5 py-0.5 rounded">Failed</span>
                </div>
                <p className="text-2xs text-content-tertiary truncate">{event.errorMessage}</p>
              </div>
              <span className="text-2xs text-content-tertiary shrink-0">
                {new Date(event.createdAt).toLocaleString()}
              </span>
            </div>
          ))}
        </div>
      )}
    </PageTransition>
  );
}

function AuditLogContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { canExportAuditLog } = usePermissions();

  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const [action, setAction] = useState(searchParams.get('action') ?? '');
  const [actorId, setActorId] = useState(searchParams.get('actorId') ?? '');
  const [resourceType, setResourceType] = useState(searchParams.get('resourceType') ?? '');
  const [dateRange, setDateRange] = useState(searchParams.get('dateRange') ?? '30d');
  const [search, setSearch] = useState(searchParams.get('search') ?? '');
  const [members, setMembers] = useState<{ id: string; name: string | null; email: string }[]>([]);
  const [membersError, setMembersError] = useState(false);

  useEffect(() => {
    apiClient.getTeamMembers().then((m) => {
      setMembers(m.map((member) => ({ id: member.userId, name: member.name, email: member.email })));
    }).catch((e) => {
      console.error(e);
      setMembersError(true);
    });
  }, []);

  const updateUrl = useCallback((params: Record<string, string>) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => { if (v) qs.set(k, v); });
    router.replace(`/audit-log?${qs}`, { scroll: false });
  }, [router]);

  const fetchEvents = useCallback(() => {
    setLoading(true);
    setError(null);
    const { from, to } = getDateRange(dateRange);
    apiClient
      .getAuditLog({
        page,
        pageSize: 25,
        action: action || undefined,
        actorId: actorId || undefined,
        resourceType: resourceType || undefined,
        from,
        to,
        search: search || undefined,
      })
      .then((res) => {
        if (page === 1) {
          setEvents(res.data);
        } else {
          setEvents((prev) => [...prev, ...res.data]);
        }
        setTotal(res.total);
      })
      .catch((e) => setError(formatErrorForUser(e)))
      .finally(() => setLoading(false));
  }, [page, action, actorId, resourceType, dateRange, search]);

  useEffect(() => {
    setPage(1);
    updateUrl({ action, actorId, resourceType, dateRange, search });
  }, [action, actorId, resourceType, dateRange, search, updateUrl]);

  useEffect(() => {
    fetchEvents();
  }, [fetchEvents]);

  const handleExport = async () => {
    try {
      const { from, to } = getDateRange(dateRange);
      const result = await apiClient.exportAuditLog({
        action: action || undefined,
        resourceType: resourceType || undefined,
        from,
        to,
      });
      const blob = new Blob([result.csv], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      // handled
    }
  };

  const hasMore = events.length < total;

  return (
    <PageTransition>
      <div className="flex items-center justify-between mb-2">
        <div>
          <h2 className="text-xl font-semibold text-content-primary tracking-tight">Audit Log</h2>
          <p className="text-sm text-content-tertiary mt-1">Track all actions across your organization</p>
        </div>
        <div className="relative group">
          <Button
            variant="secondary"
            size="sm"
            onClick={handleExport}
            disabled={!canExportAuditLog}
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </Button>
          {!canExportAuditLog && (
            <div className="absolute right-0 top-full mt-1 px-2 py-1 rounded bg-surface-tertiary text-2xs text-content-tertiary whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none z-10">
              Only admins can export
            </div>
          )}
        </div>
      </div>

      <p className="text-2xs text-content-tertiary mb-6">
        Events retained for 30 days on Free/Pro, 90 days on Team, unlimited on Business.
      </p>

      <div className="mb-4">
        <AuditHealthCard />
      </div>

      <div className="mb-4">
        <AuditFilters
          action={action}
          actorId={actorId}
          resourceType={resourceType}
          dateRange={dateRange}
          search={search}
          members={members}
          membersDisabled={membersError}
          membersDisabledTitle="Team members unavailable"
          onActionChange={setAction}
          onActorIdChange={setActorId}
          onResourceTypeChange={setResourceType}
          onDateRangeChange={setDateRange}
          onSearchChange={setSearch}
        />
      </div>

      {error && (
        <div className="flex flex-col items-center gap-3 py-12">
          <AlertCircle className="h-6 w-6 text-danger" />
          <p className="text-sm text-content-tertiary">{error}</p>
          <Button variant="ghost" size="sm" onClick={fetchEvents}>
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </Button>
        </div>
      )}

      {loading && events.length === 0 && (
        <div className="rounded-xl border border-edge">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 px-5 py-3 border-b border-edge last:border-0">
              <Skeleton className="h-2 w-2 rounded-full" />
              <Skeleton className="h-5 w-5 rounded-full" />
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-3.5 w-32" />
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="h-3 w-14 ml-auto" />
            </div>
          ))}
        </div>
      )}

      {!error && !loading && events.length === 0 && (
        <div className="flex flex-col items-center gap-3 py-16">
          <History className="h-8 w-8 text-content-tertiary" />
          <p className="text-sm text-content-tertiary">
            No activity recorded yet. Events will appear here as your team works.
          </p>
        </div>
      )}

      {events.length > 0 && (
        <>
          <StaggerList className="rounded-xl border border-edge">
            {events.map((event, i) => {
              const dateLabel = getDateLabel(event.createdAt);
              const prevLabel = i > 0 ? getDateLabel(events[i - 1].createdAt) : null;
              const showHeader = dateLabel !== prevLabel;
              return (
                <StaggerItem key={event.id}>
                  {showHeader && (
                    <div className="px-5 py-2 bg-surface-secondary/50 border-b border-edge">
                      <span className="text-2xs font-medium text-content-tertiary uppercase tracking-wider">
                        {dateLabel}
                      </span>
                    </div>
                  )}
                  <AuditEventRow event={event} />
                </StaggerItem>
              );
            })}
          </StaggerList>

          {hasMore && (
            <div className="flex justify-center mt-4">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setPage((p) => p + 1)}
                disabled={loading}
              >
                {loading ? 'Loading…' : 'Load more'}
              </Button>
            </div>
          )}
        </>
      )}
    </PageTransition>
  );
}
