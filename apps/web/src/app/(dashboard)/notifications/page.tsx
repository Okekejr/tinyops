'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import {
  Check,
  AlertTriangle,
  Info,
  ShieldAlert,
  Loader2,
  Filter,
} from 'lucide-react';
import { useNotifications } from '@/hooks/use-notifications';
import { formatRelativeTime } from '@/lib/format-relative-time';
import { PageTransition } from '@/components/ui/motion';
import { toast } from 'sonner';

const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'approvals', label: 'Approvals' },
  { id: 'rule_alerts', label: 'Rule Alerts' },
  { id: 'pr_health', label: 'PR Health' },
  { id: 'billing', label: 'Billing' },
  { id: 'team_updates', label: 'Team' },
  { id: 'deploy_safety', label: 'Deploy Safety' },
  { id: 'integration_issues', label: 'Integrations' },
  { id: 'policy_violations', label: 'Policies' },
  { id: 'cost_guard', label: 'Cost Guard' },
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

export default function NotificationsPage() {
  const router = useRouter();
  const [category, setCategory] = useState('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(0);

  const {
    notifications,
    total,
    loading,
    error,
    fetchNotifications,
    markRead,
    markAllRead,
    undoMarkAllRead,
    unreadCount,
  } = useNotifications();

  useEffect(() => {
    fetchNotifications({
      category: category === 'all' ? undefined : category,
      unreadOnly,
      limit: 20,
      offset: page * 20,
    });
  }, [category, unreadOnly, page, fetchNotifications]);

  const handleMarkAllRead = () => {
    markAllRead();
    toast('All marked as read', {
      action: { label: 'Undo', onClick: () => undoMarkAllRead() },
      duration: 5000,
    });
  };

  const handleClick = (id: string, actionUrl: string | null, readAt: string | null) => {
    if (!readAt) markRead([id]);
    if (actionUrl) router.push(actionUrl);
  };

  return (
    <PageTransition>
      <div className="max-w-3xl mx-auto">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-lg font-medium text-content-primary">
            Notifications
          </h2>
          {unreadCount > 0 && (
            <button
              onClick={handleMarkAllRead}
              className="text-xs text-accent hover:text-accent/80 transition-colors"
            >
              Mark all as read
            </button>
          )}
        </div>

        {/* Filters */}
        <div className="flex items-center gap-4 mb-6">
          <div className="flex gap-1 flex-wrap">
            {CATEGORIES.map((c) => (
              <button
                key={c.id}
                onClick={() => { setCategory(c.id); setPage(0); }}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  category === c.id
                    ? 'bg-surface-tertiary text-content-primary'
                    : 'text-content-tertiary hover:text-content-secondary hover:bg-surface-tertiary/50'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
          <button
            onClick={() => { setUnreadOnly(!unreadOnly); setPage(0); }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              unreadOnly
                ? 'bg-accent/10 text-accent'
                : 'text-content-tertiary hover:text-content-secondary'
            }`}
          >
            <Filter className="w-3 h-3" />
            Unread only
          </button>
        </div>

        {/* Content */}
        {loading && (
          <div className="space-y-2">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="h-20 rounded-lg bg-surface-secondary animate-pulse" />
            ))}
          </div>
        )}

        {error && !loading && (
          <div className="flex flex-col items-center py-16 text-center">
            <AlertTriangle className="w-8 h-8 text-content-tertiary mb-3" />
            <p className="text-sm text-content-secondary mb-4">
              Couldn&apos;t load notifications.
            </p>
            <button
              onClick={() => fetchNotifications({ category: category === 'all' ? undefined : category, unreadOnly, limit: 20, offset: page * 20 })}
              className="text-xs text-accent hover:underline"
            >
              Retry
            </button>
          </div>
        )}

        {!loading && !error && notifications.length === 0 && (
          <div className="flex flex-col items-center py-16 text-center">
            <Check className="w-8 h-8 text-success mb-3" />
            <p className="text-sm text-content-secondary">
              {unreadOnly ? 'No unread notifications.' : 'All caught up.'}
            </p>
            <p className="text-xs text-content-tertiary mt-1">
              Notifications appear here when your rules run, approvals need
              attention, or something needs your action.
            </p>
          </div>
        )}

        {!loading && !error && notifications.length > 0 && (
          <div className="space-y-1">
            {notifications.map((n, i) => {
              const Icon = SEVERITY_ICONS[n.severity] ?? Info;
              const isUnread = !n.readAt;

              return (
                <motion.button
                  key={n.id}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.02, duration: 0.15 }}
                  onClick={() => handleClick(n.id, n.actionUrl, n.readAt)}
                  className="w-full text-left flex items-start gap-3 px-4 py-3.5 rounded-lg border border-edge/50 hover:bg-surface-secondary/50 active:bg-surface-secondary transition-colors"
                >
                  {isUnread && (
                    <span className="h-2 w-2 rounded-full bg-accent shrink-0 mt-2" />
                  )}
                  {!isUnread && <span className="h-2 w-2 shrink-0" />}
                  <Icon
                    className={`w-4 h-4 shrink-0 mt-0.5 ${SEVERITY_COLORS[n.severity] ?? 'text-content-tertiary'}`}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <span
                        className={`text-sm ${
                          isUnread
                            ? 'font-medium text-content-primary'
                            : 'text-content-secondary'
                        }`}
                      >
                        {n.title}
                      </span>
                      <span className="text-2xs text-content-tertiary whitespace-nowrap shrink-0">
                        {formatRelativeTime(n.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs text-content-tertiary mt-0.5 line-clamp-2">
                      {n.body}
                    </p>
                  </div>
                </motion.button>
              );
            })}
          </div>
        )}

        {/* Pagination */}
        {total > 20 && (
          <div className="flex items-center justify-between mt-6 pt-4 border-t border-edge">
            <span className="text-xs text-content-tertiary">
              {page * 20 + 1}–{Math.min((page + 1) * 20, total)} of {total}
            </span>
            <div className="flex gap-2">
              <button
                disabled={page === 0}
                onClick={() => setPage((p) => p - 1)}
                className="px-3 py-1.5 rounded-lg border border-edge text-xs text-content-secondary hover:bg-surface-secondary disabled:opacity-50 transition-colors"
              >
                Previous
              </button>
              <button
                disabled={(page + 1) * 20 >= total}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1.5 rounded-lg border border-edge text-xs text-content-secondary hover:bg-surface-secondary disabled:opacity-50 transition-colors"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </PageTransition>
  );
}
