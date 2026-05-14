import { useState, useEffect, useCallback, useRef } from 'react';
import { apiClient } from '@/lib/api-client';
import { usePollingInterval } from '@/hooks/use-polling-interval';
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
  isStale: boolean;
  lastSuccessAt: Date | null;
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
  const [isStale, setIsStale] = useState(false);
  const [lastSuccessAt, setLastSuccessAt] = useState<Date | null>(null);
  const [paused, setPaused] = useState(false);
  const consecutiveErrorsRef = useRef(0);
  const cursorRef = useRef<string | null>(null);
  const latestTimestampRef = useRef<string | null>(null);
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
      consecutiveErrorsRef.current = 0;
      setIsStale(false);
      setLastSuccessAt(new Date());
      const newOnes = res.data.filter(
        (e) => e.createdAt && new Date(e.createdAt) > new Date(latestTimestampRef.current!),
      );
      if (newOnes.length > 0) {
        setPendingEvents(newOnes);
      }
    } catch {
      consecutiveErrorsRef.current++;
      if (consecutiveErrorsRef.current >= 5) {
        setIsStale(true);
        setPaused(true);
        setError('Activity feed paused — connection issue');
      }
      throw new Error('poll failed');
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
    consecutiveErrorsRef.current = 0;
    setError(null);
    setIsStale(false);
    setPaused(false);
    fetchInitial();
  }, [fetchInitial]);

  useEffect(() => {
    fetchInitial();
  }, [fetchInitial]);

  usePollingInterval(pollForNew, pollInterval, {
    enabled: !loading && !paused,
  });

  useEffect(() => {
    const handler = () => {
      if (paused) {
        consecutiveErrorsRef.current = 0;
        setError(null);
        setIsStale(false);
        setPaused(false);
      }
    };
    window.addEventListener('connection-retry', handler);
    return () => window.removeEventListener('connection-retry', handler);
  }, [paused]);

  return {
    events,
    loading,
    loadingMore,
    loadMoreError,
    error,
    hasMore,
    newEventCount: pendingEvents.length,
    isStale,
    lastSuccessAt,
    loadMore,
    showNewEvents,
    refresh,
  };
}
