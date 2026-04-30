'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { apiClient } from '@/lib/api-client';

interface Notification {
  id: string;
  category: string;
  title: string;
  body: string;
  actionUrl: string | null;
  resourceType: string | null;
  severity: string;
  readAt: string | null;
  createdAt: string;
}

interface UseNotificationsResult {
  unreadCount: number;
  notifications: Notification[];
  total: number;
  loading: boolean;
  error: boolean;
  fetchNotifications: (filters?: {
    unreadOnly?: boolean;
    category?: string;
    limit?: number;
    offset?: number;
  }) => Promise<void>;
  markRead: (ids: string[]) => Promise<void>;
  markAllRead: () => Promise<void>;
  undoMarkAllRead: () => void;
  refetch: () => void;
}

const POLL_INTERVAL = 30_000;

export function useNotifications(): UseNotificationsResult {
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const previouslyUnread = useRef<string[]>([]);

  const fetchUnreadCount = useCallback(async () => {
    try {
      const { count } = await apiClient.getUnreadNotificationCount();
      setUnreadCount(count);
      setError(false);
    } catch {
      // silent — badge just shows stale count
    }
  }, []);

  const fetchNotifications = useCallback(
    async (filters?: {
      unreadOnly?: boolean;
      category?: string;
      limit?: number;
      offset?: number;
    }) => {
      setLoading(true);
      setError(false);
      try {
        const data = await apiClient.getNotifications(filters);
        setNotifications(data.items);
        setTotal(data.total);
      } catch {
        setError(true);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  const markRead = useCallback(
    async (ids: string[]) => {
      setNotifications((prev) =>
        prev.map((n) =>
          ids.includes(n.id) ? { ...n, readAt: new Date().toISOString() } : n,
        ),
      );
      setUnreadCount((c) => Math.max(0, c - ids.length));
      try {
        await apiClient.markNotificationsRead(ids);
      } catch {
        // optimistic update already applied; refetch will correct if needed
      }
    },
    [],
  );

  const markAllRead = useCallback(async () => {
    previouslyUnread.current = notifications
      .filter((n) => !n.readAt)
      .map((n) => n.id);
    setNotifications((prev) =>
      prev.map((n) => (n.readAt ? n : { ...n, readAt: new Date().toISOString() })),
    );
    const prevCount = unreadCount;
    setUnreadCount(0);
    try {
      await apiClient.markAllNotificationsRead();
    } catch {
      setUnreadCount(prevCount);
    }
  }, [notifications, unreadCount]);

  const undoMarkAllRead = useCallback(() => {
    if (previouslyUnread.current.length === 0) return;
    setNotifications((prev) =>
      prev.map((n) =>
        previouslyUnread.current.includes(n.id)
          ? { ...n, readAt: null }
          : n,
      ),
    );
    setUnreadCount(previouslyUnread.current.length);
    previouslyUnread.current = [];
  }, []);

  const refetch = useCallback(() => {
    fetchUnreadCount();
    fetchNotifications();
  }, [fetchUnreadCount, fetchNotifications]);

  useEffect(() => {
    fetchUnreadCount();
    const interval = setInterval(fetchUnreadCount, POLL_INTERVAL);
    return () => clearInterval(interval);
  }, [fetchUnreadCount]);

  useEffect(() => {
    const handleFocus = () => fetchUnreadCount();
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [fetchUnreadCount]);

  return {
    unreadCount,
    notifications,
    total,
    loading,
    error,
    fetchNotifications,
    markRead,
    markAllRead,
    undoMarkAllRead,
    refetch,
  };
}
