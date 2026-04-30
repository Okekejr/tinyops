'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Bell,
  Check,
  AlertTriangle,
  Info,
  ShieldAlert,
  Zap,
  Loader2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useNotifications } from '@/hooks/use-notifications';
import { formatRelativeTime } from '@/lib/format-relative-time';

const CATEGORY_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'approvals', label: 'Approvals' },
  { id: 'rule_alerts', label: 'Alerts' },
  { id: 'team_updates', label: 'Team' },
  { id: 'billing', label: 'Billing' },
];

const SEVERITY_ICONS: Record<string, typeof Info> = {
  info: Info,
  warning: AlertTriangle,
  danger: ShieldAlert,
  success: Check,
};

const SEVERITY_COLORS: Record<string, string> = {
  info: 'text-blue-400',
  warning: 'text-amber-400',
  danger: 'text-red-400',
  success: 'text-emerald-400',
};

export function NotificationCenter() {
  const [isOpen, setIsOpen] = useState(false);
  const [activeFilter, setActiveFilter] = useState('all');
  const dropdownRef = useRef<HTMLDivElement>(null);
  const router = useRouter();

  const {
    unreadCount,
    notifications,
    loading,
    error,
    fetchNotifications,
    markRead,
    markAllRead,
    undoMarkAllRead,
    refetch,
  } = useNotifications();

  useEffect(() => {
    if (isOpen) {
      fetchNotifications({
        category: activeFilter === 'all' ? undefined : activeFilter,
        limit: 20,
      });
    }
  }, [isOpen, activeFilter, fetchNotifications]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [isOpen]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && isOpen) {
        setIsOpen(false);
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  const handleBellClick = useCallback(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 640) {
      router.push('/notifications');
      return;
    }
    setIsOpen((o) => !o);
  }, [router]);

  const handleMarkAllRead = useCallback(() => {
    markAllRead();
    toast('All marked as read', {
      action: {
        label: 'Undo',
        onClick: () => undoMarkAllRead(),
      },
      duration: 5000,
    });
  }, [markAllRead, undoMarkAllRead]);

  const handleNotificationClick = (id: string, actionUrl: string | null, readAt: string | null) => {
    if (!readAt) markRead([id]);
    setIsOpen(false);
    if (actionUrl) router.push(actionUrl);
  };

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        onClick={handleBellClick}
        className="relative flex items-center justify-center h-8 w-8 rounded-lg text-content-tertiary hover:text-content-primary hover:bg-surface-tertiary transition-colors"
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <motion.span
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ type: 'spring', stiffness: 500, damping: 25 }}
            className="absolute -top-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-danger text-2xs text-white font-medium"
          >
            {unreadCount > 9 ? '9+' : unreadCount}
          </motion.span>
        )}
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -4 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            style={{ transformOrigin: 'top right' }}
            className="absolute right-0 top-full mt-2 w-80 rounded-xl border border-edge bg-surface-secondary shadow-xl z-50 hidden sm:block"
            role="dialog"
            aria-label="Notifications"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-edge">
              <span className="text-xs font-medium text-content-primary">
                Notifications
              </span>
              <div className="flex items-center gap-3">
                {unreadCount > 0 && (
                  <button
                    onClick={handleMarkAllRead}
                    className="text-2xs text-accent hover:text-accent/80 transition-colors"
                  >
                    Mark all read
                  </button>
                )}
                <button
                  onClick={() => { setIsOpen(false); router.push('/notifications'); }}
                  className="text-2xs text-content-tertiary hover:text-content-secondary transition-colors"
                >
                  View all
                </button>
              </div>
            </div>

            {/* Category filters */}
            <div className="flex gap-1 px-3 py-2 border-b border-edge overflow-x-auto">
              {CATEGORY_FILTERS.map((f) => (
                <button
                  key={f.id}
                  onClick={() => setActiveFilter(f.id)}
                  className={`px-2.5 py-1 rounded-md text-2xs font-medium whitespace-nowrap transition-colors ${
                    activeFilter === f.id
                      ? 'bg-surface-tertiary text-content-primary'
                      : 'text-content-tertiary hover:text-content-secondary'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {/* Content */}
            <div className="max-h-80 overflow-y-auto" role="listbox">
              {loading && (
                <div className="space-y-1 p-2">
                  {[...Array(3)].map((_, i) => (
                    <div key={i} className="h-16 rounded-lg bg-surface-tertiary/30 animate-pulse" />
                  ))}
                </div>
              )}

              {error && !loading && (
                <div className="px-4 py-8 text-center">
                  <AlertTriangle className="h-5 w-5 text-content-tertiary mx-auto mb-2" />
                  <p className="text-xs text-content-secondary mb-3">
                    Couldn&apos;t load notifications.
                  </p>
                  <button
                    onClick={refetch}
                    className="text-2xs text-accent hover:underline"
                  >
                    Retry
                  </button>
                </div>
              )}

              {!loading && !error && notifications.length === 0 && (
                <div className="px-4 py-8 text-center">
                  <Check className="h-6 w-6 text-success mx-auto mb-2" />
                  <p className="text-xs text-content-secondary">
                    All caught up.
                  </p>
                  <p className="text-2xs text-content-tertiary mt-1">
                    Notifications appear here when your rules run, approvals
                    need attention, or something needs your action.
                  </p>
                </div>
              )}

              {!loading &&
                !error &&
                notifications.map((n, i) => {
                  const Icon = SEVERITY_ICONS[n.severity] ?? Info;
                  const isUnread = !n.readAt;

                  return (
                    <motion.button
                      key={n.id}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: i * 0.03, duration: 0.15 }}
                      onClick={() => handleNotificationClick(n.id, n.actionUrl, n.readAt)}
                      className="w-full text-left px-4 py-3 border-b border-edge/50 last:border-0 hover:bg-surface-tertiary/50 active:bg-surface-tertiary/80 transition-colors"
                      role="option"
                      aria-selected={false}
                    >
                      <div className="flex items-start gap-2.5">
                        {isUnread && (
                          <span className="h-2 w-2 rounded-full bg-accent shrink-0 mt-1.5" />
                        )}
                        {!isUnread && <span className="h-2 w-2 shrink-0" />}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5">
                            <Icon className={`h-3 w-3 shrink-0 ${SEVERITY_COLORS[n.severity] ?? 'text-content-tertiary'}`} />
                            <span
                              className={`text-xs truncate ${
                                isUnread
                                  ? 'font-medium text-content-primary'
                                  : 'text-content-secondary'
                              }`}
                              style={{
                                display: '-webkit-box',
                                WebkitLineClamp: 2,
                                WebkitBoxOrient: 'vertical',
                                overflow: 'hidden',
                              }}
                            >
                              {n.title}
                            </span>
                          </div>
                          <p className="text-2xs text-content-tertiary mt-0.5 truncate">
                            {n.body}
                          </p>
                          <span className="text-2xs text-content-tertiary mt-0.5 block">
                            {formatRelativeTime(n.createdAt)}
                          </span>
                        </div>
                      </div>
                    </motion.button>
                  );
                })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
