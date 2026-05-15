'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Users, AlertCircle, RefreshCw, Check, X, ArrowUp, ChevronRight, Settings } from 'lucide-react';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import Link from 'next/link';
import { apiClient } from '@/lib/api-client';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useActivityFeed } from '@/hooks/use-activity-feed';
import { DataFreshness } from '@/components/ui/data-freshness';
import { groupEventsByTime } from '@/lib/time-groups';
import { ActivityFilterChips } from './activity-filter-chips';
import type { AuditEvent } from '@tinyops/shared';
import { cn } from '@/lib/utils';
import { formatRelative } from '@/lib/format-time';

type DotColor = 'success' | 'accent' | 'danger' | 'warning';

function getActionDotColor(action: string): DotColor {
  if (action.includes('created') || action.includes('approved') || action.includes('activated') || action.includes('connected')) return 'success';
  if (action.includes('deleted') || action.includes('denied') || action.includes('deactivated') || action.includes('disconnected') || action.includes('removed')) return 'danger';
  if (action.includes('requested') || action.includes('pending')) return 'warning';
  if (action.includes('expired')) return 'warning';
  return 'accent';
}

function isSystemActor(actorId: string | undefined): boolean {
  return actorId === '00000000-0000-0000-0000-000000000001';
}

function formatActionVerb(action: string): string {
  const parts = action.split('.');
  if (parts.length < 2) return action;
  return parts[1].replace(/_/g, ' ');
}

const dotColorClass: Record<DotColor, string> = {
  success: 'bg-success',
  accent: 'bg-accent',
  danger: 'bg-danger',
  warning: 'bg-warning',
};

interface Props {
  canManageMembers?: boolean;
  onInviteClick?: () => void;
}

export function TeamActivityFeed({ canManageMembers, onInviteClick }: Props) {
  const [filter, setFilter] = useState('all');
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const feedTopRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = useReducedMotion();

  const {
    events: allEvents, loading, loadingMore, loadMoreError, error, hasMore,
    newEventCount, isStale, lastSuccessAt, loadMore, showNewEvents, refresh,
  } = useActivityFeed();

  const events = filter === 'all'
    ? allEvents
    : allEvents.filter((e) => {
        const category = e.action?.split('.')[0] ?? '';
        const categoryMap: Record<string, string> = {
          policy: 'policies', rule: 'rules', team: 'team',
          approval: 'approvals', integration: 'integrations',
          freeze: 'freezes', schedule: 'freezes',
        };
        return (categoryMap[category] ?? category) === filter;
      });

  const handleShowNewEvents = useCallback(() => {
    showNewEvents();
    feedTopRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [showNewEvents]);

  useEffect(() => {
    if (!loadMoreRef.current || !hasMore || loadingMore) return;
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) loadMore(); },
      { threshold: 0.5 },
    );
    observer.observe(loadMoreRef.current);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, loadMore, allEvents.length]);

  const limitedEvents = events.slice(0, 5);
  const timeGroups = groupEventsByTime(limitedEvents);

  const animDuration = prefersReducedMotion ? 0 : 0.3;
  const staggerDelay = prefersReducedMotion ? 0 : 0.03;
  const maxStagger = 10;

  if (loading) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5">
        <Skeleton className="h-5 w-32 mb-4" />
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="h-7 w-7 rounded-full" />
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-3 w-12 ml-auto" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5">
        <h3 className="text-sm font-medium text-content-primary mb-4">Team Activity</h3>
        <div className="flex flex-col items-center gap-3 py-4">
          <AlertCircle className="h-5 w-5 text-danger" />
          <p className="text-xs text-content-tertiary">{error}</p>
          <Button variant="ghost" size="sm" onClick={refresh}>
            <RefreshCw className="h-3 w-3" />
            Retry
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary p-5 h-[420px] flex flex-col">
      <div className="sr-only" aria-live="polite" role="status">
        {newEventCount > 0 && `${newEventCount} new ${newEventCount === 1 ? 'event' : 'events'} available`}
        {loadingMore && 'Loading more events'}
      </div>

      <div ref={feedTopRef} className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-medium text-content-primary">Team Activity</h3>
        <button
          onClick={refresh}
          className="text-content-tertiary hover:text-content-secondary transition-colors p-1"
          aria-label="Refresh activity"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      </div>

      <DataFreshness
        lastSuccessAt={lastSuccessAt}
        isStale={isStale}
        isWarning={false}
        onRetry={refresh}
        className="mb-2"
      />

      <div className="mb-3">
        <ActivityFilterChips active={filter} onChange={setFilter} />
      </div>

      <AnimatePresence>
        {newEventCount > 0 && (
          <motion.button
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: animDuration }}
            onClick={handleShowNewEvents}
            className="w-full flex items-center justify-center gap-1.5 py-1.5 mb-3 rounded-lg bg-accent/10 text-accent text-2xs font-medium hover:bg-accent/15 transition-colors"
          >
            <ArrowUp className="h-3 w-3" />
            {newEventCount} new {newEventCount === 1 ? 'event' : 'events'}
          </motion.button>
        )}
      </AnimatePresence>

      {limitedEvents.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <Users className="h-6 w-6 text-content-tertiary" />
          <p className="text-xs text-content-tertiary">
            {filter !== 'all'
              ? `No ${filter} activity yet`
              : canManageMembers
                ? "Your team's activity will appear here"
                : "Your team's activity will appear here once your team starts collaborating"}
          </p>
          {filter !== 'all' ? (
            <Button variant="ghost" size="sm" onClick={() => setFilter('all')}>
              Clear filter
            </Button>
          ) : canManageMembers && onInviteClick ? (
            <Button variant="secondary" size="sm" onClick={onInviteClick}>
              Invite Team Members
            </Button>
          ) : null}
        </div>
      ) : (
        <div role="feed" aria-busy={loadingMore} className="space-y-4 flex-1 overflow-y-auto min-h-0">
          {timeGroups.map((group) => (
            <div key={group.label}>
              <div className="flex items-center gap-2 mb-2">
                <span className="text-2xs font-medium text-content-tertiary uppercase tracking-wider">
                  {group.label}
                </span>
                <div className="flex-1 h-px bg-edge/50" aria-hidden="true" />
              </div>

              <div className="relative pl-4">
                <div className="absolute left-[7px] top-3 bottom-3 w-px bg-edge/40" aria-hidden="true" />

                <AnimatePresence>
                  {group.events.map((event, idx) => {
                    const dotColor = getActionDotColor(event.action);
                    const delay = idx < maxStagger ? idx * staggerDelay : maxStagger * staggerDelay;
                    return (
                      <motion.div
                        key={event.id}
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay, duration: animDuration }}
                        className="relative flex items-start sm:items-center gap-3 py-2 px-2 rounded-lg hover:bg-surface-tertiary/50 transition-colors duration-150"
                        role="article"
                        aria-label={`${isSystemActor(event.actorId) ? 'TinyOps automation' : (event.actorName ?? 'Unknown')} ${formatActionVerb(event.action)} ${event.resourceName ?? ''}`}
                      >
                        <div
                          className={cn(
                            'absolute -left-4 top-3.5 sm:top-1/2 sm:-translate-y-1/2 h-2 w-2 rounded-full border-2 border-surface-secondary z-10',
                            isSystemActor(event.actorId)
                              ? 'bg-transparent ring-1 ring-content-tertiary/30'
                              : dotColorClass[dotColor],
                          )}
                          aria-hidden="true"
                        />

                        {isSystemActor(event.actorId) ? (
                          <div className="h-7 w-7 rounded-full bg-surface-tertiary flex items-center justify-center shrink-0" title="Automated by TinyOps">
                            <Settings className="h-3.5 w-3.5 text-content-tertiary" />
                          </div>
                        ) : (
                          <Avatar name={event.actorName} email={event.actorEmail} size="sm" />
                        )}
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                            <span className="text-xs font-medium text-content-primary">
                              {isSystemActor(event.actorId) ? 'Automation' : (event.actorName ?? event.actorEmail?.split('@')[0] ?? 'Unknown')}
                            </span>
                            <span className="text-xs text-content-tertiary">
                              {formatActionVerb(event.action)}
                            </span>
                            {event.resourceName && (
                              <span className="text-xs text-content-secondary hover:text-accent transition-colors">
                                {event.resourceName}
                              </span>
                            )}
                          </div>
                          {event.createdAt && (
                            <span className="text-2xs text-content-tertiary sm:hidden">
                              {formatRelative(event.createdAt)}
                            </span>
                          )}
                        </div>
                        {event.action === 'approval.requested' && canManageMembers && event.resourceId && (
                          <div className="flex items-center gap-1 shrink-0">
                            <Button
                              variant="ghost" size="sm"
                              aria-label={`Approve request for ${event.resourceName ?? 'this item'}`}
                              onClick={async (e) => {
                                e.stopPropagation();
                                try {
                                  await apiClient.approveRequest(event.resourceId!);
                                  toast.success('Request approved');
                                  refresh();
                                } catch (err) { showErrorToast(err); }
                              }}
                            >
                              <Check className="h-3 w-3" />
                            </Button>
                            <Button
                              variant="ghost" size="sm"
                              aria-label={`Deny request for ${event.resourceName ?? 'this item'}`}
                              onClick={async (e) => {
                                e.stopPropagation();
                                try {
                                  await apiClient.denyRequest(event.resourceId!);
                                  toast.success('Request denied');
                                  refresh();
                                } catch (err) { showErrorToast(err); }
                              }}
                            >
                              <X className="h-3 w-3" />
                            </Button>
                          </div>
                        )}
                        {event.createdAt && (
                          <span className="text-2xs text-content-tertiary shrink-0 hidden sm:block">
                            {formatRelative(event.createdAt)}
                          </span>
                        )}
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              </div>
            </div>
          ))}

          <div ref={loadMoreRef} className="py-2">
            {loadingMore && (
              <div className="flex justify-center">
                <div className="h-4 w-4 border-2 border-accent/30 border-t-accent rounded-full animate-spin" />
              </div>
            )}
            {loadMoreError && (
              <div className="flex items-center justify-center gap-2">
                <p className="text-2xs text-content-tertiary">{loadMoreError}</p>
                <Button variant="ghost" size="sm" onClick={loadMore}>
                  <RefreshCw className="h-3 w-3" />
                  Retry
                </Button>
              </div>
            )}
          </div>

          <Link
            href="/audit-log"
            className="flex items-center justify-center gap-1.5 py-2 text-2xs text-content-tertiary hover:text-accent transition-colors"
          >
            View full audit log
            <ChevronRight className="h-3 w-3" />
          </Link>
        </div>
      )}
    </div>
  );
}
