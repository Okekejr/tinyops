'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import {
  Check,
  AlertTriangle,
  Info,
  ShieldAlert,
  Filter,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Settings,
  Mail,
  MailX,
  Bell,
} from 'lucide-react';
import { useNotifications } from '@/hooks/use-notifications';
import { apiClient } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/format-relative-time';
import { formatScheduledTime } from '@/lib/format-digest-time';
import { groupNotifications, groupByDate, type GroupedNotification } from '@/lib/group-notifications';
import { PageTransition, timing } from '@/components/ui/motion';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import { useNotificationShortcuts } from '@/hooks/use-notification-shortcuts';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'approvals', label: 'Approvals' },
  { id: 'rule_alerts', label: 'Rule Alerts' },
  { id: 'pr_health', label: 'PR Health' },
  { id: 'billing', label: 'Billing' },
  { id: 'team_updates', label: 'Team' },
  { id: 'security', label: 'Security' },
  { id: 'system_alerts', label: 'System Alerts' },
  { id: 'deploy_safety', label: 'Deploy Safety' },
  { id: 'integration_issues', label: 'Integrations' },
  { id: 'policy_violations', label: 'Policies' },
  { id: 'cost_guard', label: 'Cost Guard' },
  { id: 'product_updates', label: 'Product Updates' },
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
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [allExpanded, setAllExpanded] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(-1);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [shortcutsSeen, setShortcutsSeen] = useState(true);
  const [isMarkingCategory, setIsMarkingCategory] = useState(false);
  const [ariaAnnouncement, setAriaAnnouncement] = useState('');
  const reducedMotion = useReducedMotion();
  const [digestStatus, setDigestStatus] = useState<{
    lastSentAt: string | null;
    nextScheduledHour: number;
    hasDigestPreference: boolean;
    pendingItemCount: number;
    orgTimezone: string;
    history: Array<{ sentAt: string; itemCount: number }>;
  } | null>(null);
  const [digestStatusError, setDigestStatusError] = useState(false);

  useEffect(() => {
    apiClient.getDigestStatus().then(setDigestStatus).catch(() => {
      setDigestStatusError(true);
    });
    setShortcutsSeen(!!localStorage.getItem('tinyops:notification-shortcuts-seen'));
  }, []);

  useEffect(() => {
    setFocusedIndex(-1);
  }, [page]);

  useEffect(() => {
    if (ariaAnnouncement) {
      const t = setTimeout(() => setAriaAnnouncement(''), 3000);
      return () => clearTimeout(t);
    }
  }, [ariaAnnouncement]);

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

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const grouped = groupNotifications(notifications);
  const dateSections = groupByDate(grouped);
  const flatGroups = dateSections.flatMap((s) => s.groups);
  const hasGroups = grouped.some((g) => g.count > 1);
  const totalPages = Math.ceil(total / 20);

  useNotificationShortcuts({
    groups: flatGroups,
    focusedIndex,
    setFocusedIndex,
    category,
    page,
    setPage,
    totalPages,
    markRead,
    markCategoryRead: apiClient.markCategoryRead,
    refetch: () => fetchNotifications({
      category: category === 'all' ? undefined : category,
      unreadOnly,
      limit: 20,
      offset: page * 20,
    }),
  });

  const toggleAll = () => {
    if (allExpanded) {
      setExpandedGroups(new Set());
      setAllExpanded(false);
    } else {
      const allKeys = new Set(grouped.filter((g) => g.count > 1).map((g) => g.latest.id));
      setExpandedGroups(allKeys);
      setAllExpanded(true);
    }
  };

  return (
    <PageTransition>
      <div className="w-full">
        <PageHeader
          title="Notifications"
          subtitle="Stay on top of rule alerts, approvals, and team activity"
          actions={
            <div className="flex items-center gap-3">
              {hasGroups && (
                <button
                  onClick={toggleAll}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-edge text-xs text-content-secondary hover:text-content-primary hover:bg-surface-secondary transition-colors"
                >
                  {allExpanded ? <ChevronsDownUp className="w-3.5 h-3.5" /> : <ChevronsUpDown className="w-3.5 h-3.5" />}
                  {allExpanded ? 'Collapse all' : 'Expand all'}
                </button>
              )}
              {unreadCount > 0 && (
                <button
                  onClick={handleMarkAllRead}
                  className="px-3 py-1.5 rounded-lg bg-accent/10 text-accent text-xs font-medium hover:bg-accent/20 transition-colors"
                >
                  Mark all as read
                </button>
              )}
              <button
                className="flex items-center gap-1 px-2 py-1 rounded-md text-xs text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary transition-colors"
                onClick={() => setShowShortcuts((v) => !v)}
                aria-label="Show keyboard shortcuts"
              >
                <kbd className="px-1 py-0.5 rounded border border-edge bg-surface-secondary text-[10px] font-mono">?</kbd>
              </button>
            </div>
          }
        />

        {/* Stat cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-6">
          <div className="rounded-xl border border-edge bg-surface-secondary/30 p-4">
            <div className="flex items-center gap-2 mb-1">
              <Bell className="w-3.5 h-3.5 text-content-tertiary" />
              <span className="text-2xs text-content-tertiary uppercase tracking-wider">Unread</span>
            </div>
            <span className="text-2xl font-semibold text-content-primary">{unreadCount > 999 ? '999+' : unreadCount}</span>
          </div>
          <div className="rounded-xl border border-edge bg-surface-secondary/30 p-4">
            <div className="flex items-center gap-2 mb-1">
              <Mail className="w-3.5 h-3.5 text-content-tertiary" />
              <span className="text-2xs text-content-tertiary uppercase tracking-wider">Total</span>
            </div>
            <span className="text-2xl font-semibold text-content-primary">{total}</span>
          </div>
          <div className="rounded-xl border border-edge bg-surface-secondary/30 p-4">
            <div className="flex items-center gap-2 mb-1">
              <Settings className="w-3.5 h-3.5 text-content-tertiary" />
              <span className="text-2xs text-content-tertiary uppercase tracking-wider">Categories</span>
            </div>
            <span className="text-2xl font-semibold text-content-primary">{new Set(notifications.map((n) => n.category)).size}</span>
          </div>
        </div>

        {/* Filters */}
        <div className="flex items-center justify-between gap-4 mb-6">
          <div className="flex gap-1.5 flex-wrap">
            {CATEGORIES.map((c) => (
              <button
                key={c.id}
                onClick={() => { setCategory(c.id); setPage(0); }}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  category === c.id
                    ? 'bg-surface-tertiary text-content-primary border border-edge'
                    : 'text-content-tertiary hover:text-content-secondary hover:bg-surface-tertiary/50'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
          <button
            onClick={() => { setUnreadOnly(!unreadOnly); setPage(0); }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
              unreadOnly
                ? 'bg-accent/10 text-accent border border-accent/20'
                : 'text-content-tertiary hover:text-content-secondary border border-transparent'
            }`}
          >
            <Filter className="w-3 h-3" />
            Unread only
          </button>
        </div>

        {/* Keyboard shortcuts panel */}
        {(showShortcuts || !shortcutsSeen) && (
          <div className="flex flex-wrap items-center gap-4 px-4 py-2 mb-4 rounded-lg bg-surface-secondary/50 border border-edge text-xs text-content-tertiary">
            <span><kbd className="px-1.5 py-0.5 rounded border border-edge bg-surface-secondary text-[10px]">j</kbd>/<kbd className="px-1.5 py-0.5 rounded border border-edge bg-surface-secondary text-[10px]">k</kbd> Navigate</span>
            <span><kbd className="px-1.5 py-0.5 rounded border border-edge bg-surface-secondary text-[10px]">r</kbd> Mark read</span>
            <span><kbd className="px-1.5 py-0.5 rounded border border-edge bg-surface-secondary text-[10px]">⇧R</kbd> Category read</span>
            <span><kbd className="px-1.5 py-0.5 rounded border border-edge bg-surface-secondary text-[10px]">Enter</kbd> Open</span>
            <span><kbd className="px-1.5 py-0.5 rounded border border-edge bg-surface-secondary text-[10px]">n</kbd>/<kbd className="px-1.5 py-0.5 rounded border border-edge bg-surface-secondary text-[10px]">p</kbd> Page</span>
            {!shortcutsSeen && (
              <button
                className="text-accent hover:underline ml-auto"
                onClick={() => {
                  localStorage.setItem('tinyops:notification-shortcuts-seen', '1');
                  setShortcutsSeen(true);
                  setShowShortcuts(false);
                }}
              >
                Got it
              </button>
            )}
          </div>
        )}

        {/* Category mark-as-read */}
        {category !== 'all' && (
          <div className="mb-4">
            <Button
              variant="ghost"
              size="sm"
              className="text-xs text-content-tertiary"
              disabled={isMarkingCategory}
              onClick={async () => {
                const catLabel = CATEGORIES.find((c) => c.id === category)?.label ?? category;
                setIsMarkingCategory(true);
                try {
                  const { updated } = await apiClient.markCategoryRead(category);
                  fetchNotifications({
                    category: category === 'all' ? undefined : category,
                    unreadOnly,
                    limit: 20,
                    offset: page * 20,
                  });
                  if (updated > 0) {
                    toast.success(`${updated} ${catLabel} notifications marked as read`);
                    setAriaAnnouncement(`${updated} ${catLabel} notifications marked as read`);
                  } else {
                    toast('Already all read', { duration: 2500 });
                  }
                } catch {
                  toast.error(`Could not mark ${catLabel} as read. Try again.`);
                } finally {
                  setIsMarkingCategory(false);
                }
              }}
            >
              {isMarkingCategory ? 'Marking...' : `Mark all ${CATEGORIES.find((c) => c.id === category)?.label} as read`}
            </Button>
          </div>
        )}

        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {unreadCount} unread notifications
        </div>
        <div className="sr-only" aria-live="assertive" aria-atomic="true">
          {ariaAnnouncement}
        </div>

        {/* Content */}
        <div className="rounded-xl border border-edge bg-surface-secondary/30 overflow-hidden" role="feed" aria-busy={loading}>
          {loading && (
            <div className="p-4 space-y-2">
              {[...Array(5)].map((_, i) => (
                <div key={i} className="h-16 rounded-lg bg-surface-tertiary/20 animate-pulse" />
              ))}
            </div>
          )}

          {error && !loading && (
            <div className="flex flex-col items-center py-20 text-center">
              <AlertTriangle className="w-8 h-8 text-content-tertiary mb-3" />
              <p className="text-sm text-content-secondary mb-4">Couldn&apos;t load notifications.</p>
              <button
                onClick={() => fetchNotifications({ category: category === 'all' ? undefined : category, unreadOnly, limit: 20, offset: page * 20 })}
                className="px-4 py-2 rounded-lg border border-edge text-xs text-content-primary hover:bg-surface-secondary transition-colors"
              >
                Retry
              </button>
            </div>
          )}

          {!loading && !error && notifications.length === 0 && (
            <div className="flex flex-col items-center py-20 text-center">
              <motion.div
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ type: 'spring', stiffness: 400, damping: 20 }}
              >
                <Check className="w-8 h-8 text-success mb-3" />
              </motion.div>
              <p className="text-sm text-content-secondary">
                {unreadOnly ? 'No unread notifications.' : 'All caught up.'}
              </p>
              {digestStatus ? (
                <p className="text-xs text-content-tertiary mt-1">
                  {digestStatus.lastSentAt
                    ? `Last digest: ${formatRelativeTime(digestStatus.lastSentAt)}`
                    : digestStatus.hasDigestPreference
                      ? `Your first digest is scheduled for ${formatScheduledTime(digestStatus.nextScheduledHour, digestStatus.orgTimezone)}.`
                      : null}
                  {digestStatus.pendingItemCount > 0 && digestStatus.hasDigestPreference && (
                    <> — {digestStatus.pendingItemCount} items pending</>
                  )}
                </p>
              ) : digestStatusError ? (
                <p className="text-xs text-content-tertiary mt-1">
                  Could not load digest status.{' '}
                  <button
                    onClick={() => {
                      setDigestStatusError(false);
                      apiClient.getDigestStatus().then(setDigestStatus).catch(() => setDigestStatusError(true));
                    }}
                    className="text-accent hover:underline"
                  >
                    Retry
                  </button>
                </p>
              ) : null}
              <button
                onClick={() => router.push('/settings?tab=notifications')}
                className="text-xs text-accent hover:underline mt-3 inline-flex items-center gap-1"
              >
                <Settings className="w-3.5 h-3.5" />
                Configure notifications
              </button>
            </div>
          )}

          {!loading && !error && dateSections.length > 0 && (() => {
            let globalIdx = 0;
            return (
              <AnimatePresence mode="wait">
                <motion.div
                  key={`page-${page}-${category}`}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={reducedMotion ? { duration: 0 } : timing.micro}
                  className="divide-y divide-edge/50"
                >
                  {dateSections.map((section) => (
                    <div key={section.label}>
                      <div className="flex items-center gap-3 px-5 py-2 bg-surface-tertiary/20">
                        <span className="text-2xs text-content-tertiary uppercase tracking-wider font-medium">
                          {section.label}
                        </span>
                      </div>
                      {section.groups.map((group) => {
                        const idx = globalIdx++;
                        return (
                          <FullPageGroupItem
                            key={group.latest.id}
                            group={group}
                            isExpanded={expandedGroups.has(group.latest.id)}
                            onToggle={() => toggleGroup(group.latest.id)}
                            onClick={handleClick}
                            isFocused={focusedIndex === idx}
                          />
                        );
                      })}
                    </div>
                  ))}
                </motion.div>
              </AnimatePresence>
            );
          })()}
        </div>

        {/* Pagination */}
        {total > 20 && (
          <div className="flex items-center justify-between mt-4">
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

function FullPageGroupItem({
  group,
  isExpanded,
  onToggle,
  onClick,
  isFocused,
}: {
  group: GroupedNotification;
  isExpanded: boolean;
  onToggle: () => void;
  onClick: (id: string, actionUrl: string | null, readAt: string | null) => void;
  isFocused?: boolean;
}) {
  const n = group.latest;
  const Icon = SEVERITY_ICONS[n.severity] ?? Info;
  const isGrouped = group.count > 1;

  return (
    <div className={cn('border-b border-edge/30 last:border-0 transition-shadow duration-100', isFocused && 'ring-2 ring-accent/50 rounded-lg')} data-notification tabIndex={0}>
      <button
        onClick={() => {
          if (isGrouped) onToggle();
          else onClick(n.id, n.actionUrl, n.readAt);
        }}
        className="w-full text-left flex items-start gap-3 px-5 py-3.5 hover:bg-surface-tertiary/30 active:bg-surface-tertiary/50 transition-colors"
      >
        <div className="flex items-center gap-2 mt-0.5">
          {group.hasUnread && (
            <span className="h-1.5 w-1.5 rounded-full bg-accent shrink-0" />
          )}
          <Icon className={`w-4 h-4 shrink-0 ${SEVERITY_COLORS[n.severity] ?? 'text-content-tertiary'}`} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className={`text-sm truncate ${group.hasUnread ? 'font-medium text-content-primary' : 'text-content-secondary'}`}>
                {n.title}
              </span>
              {isGrouped && (
                <span className="bg-surface-tertiary text-2xs font-medium rounded-md px-1.5 py-0.5 text-content-secondary shrink-0">
                  x{group.count}
                </span>
              )}
              {isGrouped && (
                <ChevronDown className={`w-3 h-3 text-content-tertiary transition-transform shrink-0 ${isExpanded ? 'rotate-180' : ''}`} />
              )}
            </div>
            <span className="text-2xs text-content-tertiary whitespace-nowrap shrink-0">
              {formatRelativeTime(n.createdAt)}
            </span>
          </div>
          <p className="text-xs text-content-tertiary mt-0.5 line-clamp-2">{n.body}</p>
          <div className="flex items-center gap-2 mt-1">
            {isGrouped && (
              <span className="text-2xs text-content-tertiary/60">{group.count} occurrences in last hour</span>
            )}
            {n.emailSentAt && (
              <span className="relative group/tip">
                <Mail className="w-3 h-3 text-content-tertiary" />
                <span className="absolute left-full ml-1 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded bg-surface-tertiary border border-edge text-2xs text-content-secondary whitespace-nowrap opacity-0 group-hover/tip:opacity-100 transition-opacity pointer-events-none z-10">
                  Email sent {new Date(n.emailSentAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                </span>
              </span>
            )}
            {!n.emailSentAt && n.readAt && (
              <span className="relative group/tip">
                <MailX className="w-3 h-3 text-content-tertiary/50" />
                <span className="absolute left-full ml-1 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded bg-surface-tertiary border border-edge text-2xs text-content-secondary whitespace-nowrap opacity-0 group-hover/tip:opacity-100 transition-opacity pointer-events-none z-10">
                  Email skipped (read in-app)
                </span>
              </span>
            )}
            {n.reason && (
              <span className="text-2xs text-content-tertiary italic">via {n.reason}</span>
            )}
          </div>
        </div>
      </button>

      <AnimatePresence>
        {isGrouped && isExpanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden bg-surface-tertiary/10"
          >
            {group.items.slice(1).map((item) => (
              <button
                key={item.id}
                onClick={() => onClick(item.id, item.actionUrl, item.readAt)}
                className="w-full text-left px-5 py-2.5 pl-14 hover:bg-surface-tertiary/20 transition-colors border-t border-edge/20"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-content-secondary truncate">{item.title}</span>
                  <span className="text-2xs text-content-tertiary whitespace-nowrap">{formatRelativeTime(item.createdAt)}</span>
                </div>
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
