'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api-client';

export interface Notification {
  id: string;
  category: string;
  title: string;
  body: string;
  actionUrl: string | null;
  resourceType: string | null;
  resourceId: string | null;
  severity: string;
  readAt: string | null;
  emailSentAt: string | null;
  reason: string | null;
  createdAt: string;
}

export type DeliveryHealth = 'healthy' | 'degraded' | 'unknown';

interface UseNotificationsResult {
  unreadCount: number;
  notifications: Notification[];
  total: number;
  loading: boolean;
  error: boolean;
  deliveryHealth: DeliveryHealth;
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

const UNREAD_POLL_INTERVAL = 15_000;
const DELIVERY_HEALTH_POLL_INTERVAL_MS = 60_000;
const DELIVERY_DEGRADED_THRESHOLD_PERCENT = 90;

export function useNotifications(): UseNotificationsResult {
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [deliveryHealth, setDeliveryHealth] = useState<DeliveryHealth>('unknown');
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
        setNotifications(data.items.map((item: Record<string, unknown>) => ({
          ...item,
          resourceId: (item.resourceId as string | null) ?? null,
          emailSentAt: (item.emailSentAt as string | null) ?? null,
          reason: (item.reason as string | null) ?? null,
        })) as Notification[]);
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
      setNotifications((prev) =>
        prev.map((n) =>
          previouslyUnread.current.includes(n.id)
            ? { ...n, readAt: null }
            : n,
        ),
      );
      toast.error('Failed to mark notifications as read', {
        action: { label: 'Retry', onClick: () => markAllRead() },
      });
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

    const poll = () => {
      if (document.visibilityState === 'visible') {
        fetchUnreadCount();
      }
    };

    const interval = setInterval(poll, UNREAD_POLL_INTERVAL);
    return () => clearInterval(interval);
  }, [fetchUnreadCount]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        fetchUnreadCount();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [fetchUnreadCount]);

  useEffect(() => {
    const check = async () => {
      try {
        const stats = await apiClient.getDeliveryStats();
        setDeliveryHealth(
          stats.sendRate !== null && stats.sendRate < DELIVERY_DEGRADED_THRESHOLD_PERCENT ? 'degraded' : 'healthy'
        );
      } catch {
        // Don't change state on fetch failure — keep last known
      }
    };
    check();
    const timer = setInterval(check, DELIVERY_HEALTH_POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);

  return {
    unreadCount,
    notifications,
    total,
    loading,
    error,
    deliveryHealth,
    fetchNotifications,
    markRead,
    markAllRead,
    undoMarkAllRead,
    refetch,
  };
}
