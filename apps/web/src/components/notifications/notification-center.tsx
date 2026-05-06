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
  ChevronDown,
  Settings,
} from 'lucide-react';
import { toast } from 'sonner';
import { useNotifications } from '@/hooks/use-notifications';
import { apiClient } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/format-relative-time';
import { formatNextDigest } from '@/lib/format-digest-time';
import { groupNotifications, groupByDate, type GroupedNotification } from '@/lib/group-notifications';

const CATEGORY_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'approvals', label: 'Approvals' },
  { id: 'rule_alerts', label: 'Alerts' },
  { id: 'team_updates', label: 'Team' },
  { id: 'billing', label: 'Billing' },
  { id: 'security', label: 'Security' },
  { id: 'system_alerts', label: 'System' },
  { id: 'pr_health', label: 'PR Health' },
  { id: 'cost_guard', label: 'Cost' },
  { id: 'deploy_safety', label: 'Deploys' },
  { id: 'policy_violations', label: 'Policies' },
  { id: 'integration_issues', label: 'Integrations' },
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

const BANNER_KEY = 'tinyops:notif-v2-banner-dismissed';

export function NotificationCenter() {
  const [isOpen, setIsOpen] = useState(false);
  const [activeFilter, setActiveFilter] = useState('all');
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [bannerDismissed, setBannerDismissed] = useState(true);
  const [isRinging, setIsRinging] = useState(false);
  const [lastFetchFailed, setLastFetchFailed] = useState(false);
  const [lastSuccessAt, setLastSuccessAt] = useState<Date | null>(null);
  const [consecutiveOpenFailures, setConsecutiveOpenFailures] = useState(0);
  const [digestInfo, setDigestInfo] = useState<{
    nextScheduledHour: number;
    orgTimezone: string;
    pendingItemCount: number;
  } | null>(null);
  const prevUnreadRef = useRef(0);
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
    setBannerDismissed(localStorage.getItem(BANNER_KEY) === 'true');
  }, []);

  useEffect(() => {
    if (unreadCount > prevUnreadRef.current && prevUnreadRef.current !== 0 && !isOpen) {
      setIsRinging(true);
      const timeout = setTimeout(() => setIsRinging(false), 1500);
      return () => clearTimeout(timeout);
    }
    prevUnreadRef.current = unreadCount;
  }, [unreadCount, isOpen]);

  useEffect(() => {
    if (isOpen) {
      fetchNotifications({ limit: 60 })
        .then(() => {
          setLastFetchFailed(false);
          setLastSuccessAt(new Date());
          setConsecutiveOpenFailures(0);
        })
        .catch(() => {
          setLastFetchFailed(true);
          setConsecutiveOpenFailures((prev) => prev + 1);
        });
      apiClient.getDigestStatus()
        .then((d) => setDigestInfo({
          nextScheduledHour: d.nextScheduledHour,
          orgTimezone: d.orgTimezone,
          pendingItemCount: d.pendingItemCount,
        }))
        .catch(() => void 0);
    }
  }, [isOpen, fetchNotifications]);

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
      if (e.key === 'Escape' && isOpen) setIsOpen(false);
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
      action: { label: 'Undo', onClick: () => undoMarkAllRead() },
      duration: 5000,
    });
  }, [markAllRead, undoMarkAllRead]);

  const getNotificationDestination = (n: typeof notifications[number]): string | null => {
    if (n.actionUrl) return n.actionUrl;
    switch (n.category) {
      case 'org_lifecycle': return '/settings?tab=danger';
      case 'approvals': return '/approvals';
      case 'billing': return '/settings?tab=billing';
      case 'rule_alerts': return '/rules';
      case 'security': return '/settings?tab=security';
      case 'team_updates': return '/settings?tab=team';
      case 'policy_violations': return '/policies';
      case 'integration_issues': return '/settings?tab=integrations';
      default: return null;
    }
  };

  const handleNotificationClick = (id: string, actionUrl: string | null, readAt: string | null) => {
    if (!readAt) markRead([id]);
    setIsOpen(false);
    const n = notifications.find((notif) => notif.id === id);
    const destination = n ? getNotificationDestination(n) : actionUrl;
    if (destination) router.push(destination);
  };

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const dismissBanner = () => {
    setBannerDismissed(true);
    localStorage.setItem(BANNER_KEY, 'true');
  };

  const hasUrgentUnread = notifications.some(
    (n) => !n.readAt && n.severity === 'danger' && n.category === 'approvals',
  );
  const showStaleIndicator = consecutiveOpenFailures >= 2;

  const MAX_VISIBLE_GROUPS = 5;

  const filtered = activeFilter === 'all'
    ? notifications
    : notifications.filter((n) => n.category === activeFilter);
  const grouped = groupNotifications(filtered);
  const capped = grouped.slice(0, MAX_VISIBLE_GROUPS);
  const dateSections = groupByDate(capped);

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        onClick={handleBellClick}
        className="relative flex items-center justify-center h-8 w-8 rounded-lg text-content-tertiary hover:text-content-primary hover:bg-surface-tertiary transition-colors"
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
      >
        <motion.div
          animate={isRinging ? {
            rotate: [0, 15, -15, 12, -12, 8, -8, 0],
          } : { rotate: 0 }}
          transition={isRinging ? { duration: 0.8, ease: 'easeInOut' } : {}}
          style={{ transformOrigin: 'top center' }}
        >
          <Bell className="h-4 w-4" />
        </motion.div>
        {unreadCount > 0 && (
          <motion.span
            key={unreadCount}
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ type: 'spring', stiffness: 500, damping: 25 }}
            className={`absolute -top-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-danger text-2xs text-white font-medium ${
              hasUrgentUnread ? 'ring-2 ring-red-500/60' : ''
            }`}
          >
            {unreadCount > 9 ? '9+' : unreadCount}
          </motion.span>
        )}
        {showStaleIndicator && (
          <span className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full bg-amber-400" aria-label="Notification data may be stale" />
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
              <span className="text-xs font-medium text-content-primary">Notifications</span>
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

            {/* Upgrade banner */}
            {!bannerDismissed && (
              <div className="flex items-center justify-between px-3 py-2 bg-accent/5 border-b border-edge">
                <span className="text-2xs text-accent">Notifications now group similar alerts</span>
                <button onClick={dismissBanner} className="text-2xs text-content-tertiary hover:text-content-secondary ml-2">
                  Dismiss
                </button>
              </div>
            )}

            {/* Category filters */}
            <div className="flex gap-1 px-3 py-2 border-b border-edge overflow-x-auto scrollbar-hide">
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

            {/* Content — fixed height prevents layout shift on tab switch */}
            <div className="h-80 overflow-y-auto" role="listbox">
              {loading && notifications.length === 0 && (
                <div className="space-y-1 p-2">
                  {[...Array(5)].map((_, i) => (
                    <div key={i} className="h-14 rounded-lg bg-surface-tertiary/30 animate-pulse" />
                  ))}
                </div>
              )}

              {error && !loading && notifications.length === 0 && (
                <div className="px-4 py-8 text-center">
                  <AlertTriangle className="h-5 w-5 text-content-tertiary mx-auto mb-2" />
                  <p className="text-xs text-content-secondary mb-3">Couldn&apos;t load notifications.</p>
                  <button onClick={refetch} className="text-2xs text-accent hover:underline">Retry</button>
                </div>
              )}

              {!loading && !error && filtered.length === 0 && (
                <div className="px-4 py-8 text-center">
                  <motion.div
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    transition={{ type: 'spring', stiffness: 400, damping: 20 }}
                  >
                    <Check className="h-6 w-6 text-success mx-auto mb-2" />
                  </motion.div>
                  <p className="text-xs text-content-secondary">All caught up.</p>
                  <p className="text-2xs text-content-tertiary mt-1">
                    Notifications are delivered when you open this panel.
                  </p>
                  {digestInfo ? (
                    <p className="text-2xs text-content-tertiary mt-1">
                      Next digest: {formatNextDigest(digestInfo.nextScheduledHour, digestInfo.orgTimezone)}
                      {digestInfo.pendingItemCount > 0 && ` — ${digestInfo.pendingItemCount} items pending`}
                    </p>
                  ) : (
                    <p className="text-2xs text-content-tertiary mt-1">
                      Digest emails are sent each morning.
                    </p>
                  )}
                  <button
                    onClick={() => { setIsOpen(false); router.push('/settings?tab=notifications'); }}
                    className="text-2xs text-accent hover:underline mt-2 inline-flex items-center gap-1"
                  >
                    <Settings className="w-3 h-3" />
                    Configure notifications
                  </button>
                </div>
              )}

              {!loading && !error && filtered.length > 0 && dateSections.map((section) => (
                <div key={section.label}>
                  <DateSeparator label={section.label} />
                  {section.groups.map((group) => (
                    <NotificationGroupItem
                      key={group.latest.id}
                      group={group}
                      isExpanded={expandedGroups.has(group.latest.id)}
                      onToggle={() => toggleGroup(group.latest.id)}
                      onClick={handleNotificationClick}
                    />
                  ))}
                </div>
              ))}

              {grouped.length > MAX_VISIBLE_GROUPS && (
                <div className="px-4 py-2 border-t border-edge/50">
                  <button
                    onClick={() => { setIsOpen(false); router.push('/notifications'); }}
                    className="text-2xs text-accent hover:underline w-full text-center"
                  >
                    View all {grouped.length} notifications
                  </button>
                </div>
              )}
            </div>

            {lastFetchFailed && (
              <div className="border-t border-edge px-3 py-2 bg-warning/5 flex items-center justify-between">
                <p className="text-2xs text-content-tertiary">
                  Couldn&apos;t load notifications.
                  {lastSuccessAt && ` Last updated ${formatRelativeTime(lastSuccessAt.toISOString())}.`}
                </p>
                <button
                  onClick={() => fetchNotifications({ limit: 60 }).then(() => {
                    setLastFetchFailed(false);
                    setLastSuccessAt(new Date());
                    setConsecutiveOpenFailures(0);
                  }).catch(() => {
                    setConsecutiveOpenFailures((prev) => prev + 1);
                  })}
                  className="text-2xs text-accent hover:underline ml-2 shrink-0"
                >
                  Retry
                </button>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function DateSeparator({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 px-4 py-1.5">
      <div className="h-px flex-1 bg-edge/30" />
      <span className="text-2xs text-content-tertiary uppercase tracking-wider font-medium">
        {label}
      </span>
      <div className="h-px flex-1 bg-edge/30" />
    </div>
  );
}

function NotificationGroupItem({
  group,
  isExpanded,
  onToggle,
  onClick,
}: {
  group: GroupedNotification;
  isExpanded: boolean;
  onToggle: () => void;
  onClick: (id: string, actionUrl: string | null, readAt: string | null) => void;
}) {
  const n = group.latest;
  const Icon = SEVERITY_ICONS[n.severity] ?? Info;
  const isGrouped = group.count > 1;

  return (
    <div>
      <button
        onClick={() => {
          if (isGrouped) onToggle();
          else onClick(n.id, n.actionUrl, n.readAt);
        }}
        className="w-full text-left px-4 py-3 border-b border-edge/50 last:border-0 hover:bg-surface-tertiary/50 active:bg-surface-tertiary/80 transition-colors"
        role="option"
        aria-selected={false}
      >
        <div className="flex items-start gap-2">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5">
              {group.hasUnread && (
                <span className="h-1.5 w-1.5 rounded-full bg-accent shrink-0" />
              )}
              <Icon className={`h-3 w-3 shrink-0 ${SEVERITY_COLORS[n.severity] ?? 'text-content-tertiary'}`} />
              <span className={`text-xs truncate ${group.hasUnread ? 'font-medium text-content-primary' : 'text-content-secondary'}`}>
                {n.title}
              </span>
              {isGrouped && (
                <span className="bg-surface-tertiary text-2xs font-medium rounded-md px-1.5 py-0.5 text-content-secondary shrink-0">
                  x{group.count}
                </span>
              )}
              {isGrouped && (
                <ChevronDown className={`w-3 h-3 text-content-tertiary transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
              )}
            </div>
            <p className="text-2xs text-content-tertiary mt-0.5 truncate">{n.body}</p>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="text-2xs text-content-tertiary">{formatRelativeTime(n.createdAt)}</span>
              {isGrouped && (
                <span className="text-2xs text-content-tertiary/60">
                  {group.count} in last hour
                </span>
              )}
            </div>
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
            className="overflow-hidden"
          >
            {group.items.slice(1).map((item) => (
              <button
                key={item.id}
                onClick={() => onClick(item.id, item.actionUrl, item.readAt)}
                className="w-full text-left pl-9 pr-4 py-2 border-b border-edge/30 last:border-0 hover:bg-surface-tertiary/30 transition-colors"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-2xs text-content-secondary truncate">{item.title}</span>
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
