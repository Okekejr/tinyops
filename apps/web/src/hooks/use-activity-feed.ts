import { useState, useEffect, useCallback, useRef } from 'react';
import { apiClient } from '@/lib/api-client';
import type { AuditEvent } from '@tinyops/shared';

interface UseActivityFeedOptions {
  pageSize?: number;
  pollInterval?: number;
  filter?: string;
}

interface UseActivityFeedReturn {
  events: AuditEvent[];
  loading: boolean;
  loadingMore: boolean;
  loadMoreError: string | null;
  error: string | null;
  hasMore: boolean;
  newEventCount: number;
  loadMore: () => void;
  showNewEvents: () => void;
  refresh: () => void;
}

export function useActivityFeed(options: UseActivityFeedOptions = {}): UseActivityFeedReturn {
  const { pageSize = 20, pollInterval = 30_000, filter } = options;
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [pendingEvents, setPendingEvents] = useState<AuditEvent[]>([]);
  const cursorRef = useRef<string | null>(null);
  const latestTimestampRef = useRef<string | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval>>();
  const loadedRef = useRef(false);

  const fetchInitial = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await apiClient.getTeamActivity({ pageSize, filter });
      setEvents(res.data);
      setHasMore(res.hasMore);
      cursorRef.current = res.nextCursor;
      if (res.data.length > 0 && res.data[0].createdAt) {
        latestTimestampRef.current = new Date(res.data[0].createdAt).toISOString();
      }
      loadedRef.current = true;
    } catch {
      setError('Unable to load activity');
    } finally {
      setLoading(false);
    }
  }, [pageSize, filter]);

  const pollForNew = useCallback(async () => {
    if (!latestTimestampRef.current) return;
    if (document.hidden) return;
    try {
      const res = await apiClient.getTeamActivity({ pageSize: 50, filter });
      const newOnes = res.data.filter(
        (e) => e.createdAt && new Date(e.createdAt) > new Date(latestTimestampRef.current!),
      );
      if (newOnes.length > 0) {
        setPendingEvents(newOnes);
      }
    } catch {
      // Silent — polling failure is not user-facing
    }
  }, [filter]);

  const loadMore = useCallback(async () => {
    if (!cursorRef.current || loadingMore) return;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const res = await apiClient.getTeamActivity({
        since: cursorRef.current,
        pageSize,
        filter,
      });
      setEvents((prev) => [...prev, ...res.data]);
      setHasMore(res.hasMore);
      cursorRef.current = res.nextCursor;
    } catch {
      setLoadMoreError('Failed to load more activity');
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, pageSize, filter]);

  const showNewEvents = useCallback(() => {
    setEvents((prev) => [...pendingEvents, ...prev]);
    if (pendingEvents.length > 0 && pendingEvents[0].createdAt) {
      latestTimestampRef.current = new Date(pendingEvents[0].createdAt).toISOString();
    }
    setPendingEvents([]);
  }, [pendingEvents]);

  const refresh = useCallback(() => {
    setPendingEvents([]);
    fetchInitial();
  }, [fetchInitial]);

  useEffect(() => {
    fetchInitial();
  }, [fetchInitial]);

  useEffect(() => {
    if (!loadedRef.current) return;
    intervalRef.current = setInterval(pollForNew, pollInterval);
    return () => clearInterval(intervalRef.current);
  }, [pollForNew, pollInterval, loading]);

  return {
    events,
    loading,
    loadingMore,
    loadMoreError,
    error,
    hasMore,
    newEventCount: pendingEvents.length,
    loadMore,
    showNewEvents,
    refresh,
  };
}
