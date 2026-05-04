'use client';

import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Bell, Check, AlertTriangle, ExternalLink } from 'lucide-react';
import type { Finding } from '@/lib/pr-health';
import { RULE_ACTIONS } from '@/lib/pr-health';
import { SnoozePopover } from './snooze-popover';

interface NotificationBellProps {
  findings: Finding[];
  onSnooze?: (findingId: string, days: number) => void;
  onDismiss?: (findingId: string) => void;
  pendingIds?: Set<string>;
}

const LAST_READ_KEY = 'tinyops:pr-health:lastReadAt';

export function NotificationBell({ findings, onSnooze, onDismiss, pendingIds }: NotificationBellProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [lastReadAt, setLastReadAt] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setLastReadAt(localStorage.getItem(LAST_READ_KEY));
  }, []);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (ref.current && !ref.current.contains(target)) {
        const menu = (target as Element).closest?.('[role="menu"]');
        if (menu) return;
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const unreadCount = findings.filter((f) => {
    if (!lastReadAt) return true;
    if (!f.lastSeenAt) return true;
    return new Date(f.lastSeenAt) > new Date(lastReadAt);
  }).length;

  const handleMarkAllRead = () => {
    const now = new Date().toISOString();
    localStorage.setItem(LAST_READ_KEY, now);
    setLastReadAt(now);
  };

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="relative flex items-center justify-center h-8 w-8 rounded-lg text-content-tertiary hover:text-content-primary hover:bg-surface-tertiary transition-colors"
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
            initial={{ opacity: 0, scale: 0.95, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -8 }}
            transition={{ duration: 0.15 }}
            className="absolute right-0 top-full mt-2 w-80 rounded-xl border border-edge bg-surface-secondary shadow-xl z-50"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-edge">
              <span className="text-xs font-medium text-content-primary">Notifications</span>
              {unreadCount > 0 && (
                <button
                  onClick={handleMarkAllRead}
                  className="text-2xs text-accent hover:text-accent-muted transition-colors"
                >
                  Mark all read
                </button>
              )}
            </div>

            <div className="max-h-80 overflow-y-auto">
              {findings.length === 0 ? (
                <div className="px-4 py-8 text-center">
                  <Check className="h-6 w-6 text-success mx-auto mb-2" />
                  <p className="text-xs text-content-secondary">No new notifications.</p>
                  <p className="text-2xs text-content-tertiary">Your PRs are healthy.</p>
                </div>
              ) : (
                findings.map((f) => {
                  const isUnread = !lastReadAt || !f.lastSeenAt || new Date(f.lastSeenAt) > new Date(lastReadAt);

                  return (
                    <div
                      key={f.id ?? `${f.prNumber}-${f.rule}`}
                      className="px-4 py-3 border-b border-edge last:border-0 hover:bg-surface-tertiary/50 transition-colors"
                    >
                      <div className="flex items-start gap-2.5">
                        {isUnread && (
                          <span className="h-2 w-2 rounded-full bg-accent shrink-0 mt-1.5" />
                        )}
                        {!isUnread && <span className="h-2 w-2 shrink-0" />}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5">
                            <AlertTriangle className="h-3 w-3 text-warning shrink-0" />
                            <span className="text-xs font-medium text-content-primary truncate">
                              PR #{f.prNumber} {RULE_ACTIONS[f.rule]?.label ? `is ${RULE_ACTIONS[f.rule].label.toLowerCase()}` : ''}
                            </span>
                          </div>
                          <p className="text-2xs text-content-tertiary mt-0.5 truncate">
                            {f.detail} · @{f.author}
                          </p>
                          <div className="flex items-center gap-2 mt-1.5">
                            <a
                              href={f.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-2xs text-accent hover:underline"
                            >
                              View
                            </a>
                            {onSnooze && f.id && f.rule === 'stale_pr' && (
                              <SnoozePopover
                                onSnooze={(days) => { setIsOpen(false); onSnooze(f.id!, days); }}
                                disabled={pendingIds?.has(f.id)}
                              />
                            )}
                            {onDismiss && f.id && (
                              <button
                                onClick={() => { setIsOpen(false); onDismiss(f.id!); }}
                                disabled={pendingIds?.has(f.id)}
                                className="text-2xs text-content-tertiary hover:text-content-secondary disabled:opacity-40"
                              >
                                Dismiss
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
