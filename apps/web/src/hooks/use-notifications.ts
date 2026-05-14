'use client';

import { useState, useCallback, useRef } from 'react';
import { toast } from 'sonner';
import { apiClient, ApiError } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { logger } from '@/lib/logger';
import { usePollingInterval } from '@/hooks/use-polling-interval';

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
  const notificationsRef = useRef(notifications);
  notificationsRef.current = notifications;
  const unreadCountRef = useRef(unreadCount);
  unreadCountRef.current = unreadCount;

  const fetchUnreadCount = useCallback(async () => {
    try {
      const { count } = await apiClient.getUnreadNotificationCount();
      setUnreadCount(count);
      setError(false);
    } catch (err) {
      logger.error('Unread count poll failed', { err });
      throw err;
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
      if (ids.length === 0) return;
      const prevNotifications = notificationsRef.current;
      const prevCount = unreadCountRef.current;
      setNotifications((prev) =>
        prev.map((n) =>
          ids.includes(n.id) ? { ...n, readAt: new Date().toISOString() } : n,
        ),
      );
      setUnreadCount((c) => Math.max(0, c - ids.length));
      try {
        await apiClient.markNotificationsRead(ids);
      } catch (e) {
        setNotifications(prevNotifications);
        setUnreadCount(prevCount);
        if (ids.length > 1 || (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 404)) {
          showErrorToast(e, { onRetry: () => markRead(ids) });
        }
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

  usePollingInterval(fetchUnreadCount, UNREAD_POLL_INTERVAL);

  usePollingInterval(async () => {
    try {
      const stats = await apiClient.getDeliveryStats();
      setDeliveryHealth(
        stats.sendRate !== null && stats.sendRate < DELIVERY_DEGRADED_THRESHOLD_PERCENT ? 'degraded' : 'healthy'
      );
    } catch (err) {
      logger.error('Delivery health check failed', { err });
      throw err;
    }
  }, DELIVERY_HEALTH_POLL_INTERVAL_MS);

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
