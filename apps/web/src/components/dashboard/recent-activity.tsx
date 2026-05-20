'use client';

import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { Check, X, Clock, SkipForward, Activity } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { safeLocalStorage } from '@/lib/safe-storage';
import { formatRelative } from '@/lib/format-time';
import { Skeleton } from '@/components/ui/skeleton';
import { InlineError } from '@/components/ui/inline-error';
import { GhostData } from '@/components/ui/ghost-data';
import { formatErrorForUser } from '@/lib/format-error';
import type { Execution } from '@tinyops/shared';

interface RecentActivityProps {
  ruleNames?: Map<string, string>;
  ruleNamesError?: boolean;
  onRetryRuleNames?: () => Promise<Map<string, string>>;
}

const statusIcons: Record<string, { icon: typeof Check; color: string }> = {
  success: { icon: Check, color: 'text-success' },
  failure: { icon: X, color: 'text-danger' },
  timeout: { icon: Clock, color: 'text-warning' },
  skipped: { icon: SkipForward, color: 'text-content-tertiary' },
};

function getDateGroup(dateStr: string | Date): string {
  const date = new Date(dateStr);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const weekStart = new Date(today);
  weekStart.setDate(weekStart.getDate() - today.getDay());

  if (date >= today) return 'Today';
  if (date >= yesterday) return 'Yesterday';
  if (date >= weekStart) return 'This Week';
  return 'Earlier';
}

const LAST_VISIT_KEY = 'tinyops_last_dashboard_visit';

export function RecentActivity({ ruleNames, ruleNamesError, onRetryRuleNames }: RecentActivityProps) {
  const [executions, setExecutions] = useState<Execution[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [lastVisit, setLastVisit] = useState<number | null>(null);

  useEffect(() => {
    const stored = safeLocalStorage.getItem(LAST_VISIT_KEY);
    if (stored) setLastVisit(Number(stored));
    safeLocalStorage.setItem(LAST_VISIT_KEY, String(Date.now()));
  }, []);

  const fetchActivity = () => {
    setLoading(true);
    setFetchError(null);
    apiClient
      .getExecutions({ pageSize: 10 })
      .then((res) => {
        setExecutions(res.data ?? []);
      })
      .catch((e) => {
        setFetchError(formatErrorForUser(e));
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchActivity();
  }, []);

  const grouped = useMemo(() => {
    if (executions.length === 0) return [];

    const groups: { label: string; items: Execution[]; showNewDividerAfterIndex?: number }[] = [];
    let currentLabel = '';
    let currentItems: Execution[] = [];

    for (const exec of executions) {
      const group = exec.startedAt ? getDateGroup(exec.startedAt) : 'Earlier';
      if (group !== currentLabel) {
        if (currentItems.length > 0) {
          groups.push({ label: currentLabel, items: currentItems });
        }
        currentLabel = group;
        currentItems = [exec];
      } else {
        currentItems.push(exec);
      }
    }
    if (currentItems.length > 0) {
      groups.push({ label: currentLabel, items: currentItems });
    }

    if (lastVisit) {
      for (const group of groups) {
        for (let i = 0; i < group.items.length; i++) {
          const execTime = group.items[i].startedAt
            ? new Date(group.items[i].startedAt!).getTime()
            : 0;
          if (execTime < lastVisit) {
            group.showNewDividerAfterIndex = i;
            break;
          }
        }
      }
    }

    return groups;
  }, [executions, lastVisit]);

  if (loading) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5">
        <Skeleton className="h-5 w-28 mb-4" />
        <div className="space-y-3">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="h-5 w-5 rounded-full" />
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-4 w-14 ml-auto" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (fetchError) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5">
        <InlineError message="Unable to load recent activity" onRetry={fetchActivity} />
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary p-5" aria-live="polite">
      <h3 className="text-sm font-medium text-content-primary mb-4">Recent Activity</h3>

      {ruleNamesError && (
        <InlineError
          compact
          message="Rule names couldn't be loaded — showing IDs"
          onRetry={() => onRetryRuleNames?.()}
          className="mb-3"
        />
      )}

      {executions.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-6">
          <Activity className="h-5 w-5 text-content-tertiary" />
          <p className="text-sm text-content-secondary">
            No activity yet. Events will appear here as your rules run.
          </p>
        </div>
      ) : (
        <div className="space-y-1">
          {grouped.map((group) => (
            <div key={group.label}>
              <div className="text-[11px] font-medium text-content-tertiary uppercase tracking-wider px-2 pt-3 pb-1">
                {group.label}
              </div>
              <AnimatePresence>
                {group.items.map((exec, idx) => {
                  const statusConfig = statusIcons[exec.status] ?? statusIcons.skipped;
                  const Icon = statusConfig.icon;
                  const name = ruleNames?.get(exec.ruleId);
                  const statusText = exec.status === 'success' ? 'passed' : exec.status;

                  return (
                    <div key={exec.id}>
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        className="flex items-center gap-3 py-2 px-2 rounded-lg hover:bg-surface-tertiary/50 transition-colors"
                      >
                        <Icon className={`h-4 w-4 shrink-0 ${statusConfig.color}`} />
                        <Link
                          href={`/logs?execution=${exec.id}`}
                          className="flex-1 text-xs text-content-secondary truncate hover:text-content-primary transition-colors"
                        >
                          {name ? (
                            <span>{name} {statusText}</span>
                          ) : ruleNamesError ? (
                            <span className="inline-flex items-center gap-1">
                              <GhostData
                                value={undefined}
                                fallback={`Rule #${exec.ruleId.slice(0, 4)}`}
                                onRetry={async () => {
                                  const map = await onRetryRuleNames?.();
                                  return map?.get(exec.ruleId);
                                }}
                              />
                              {' '}{statusText}
                            </span>
                          ) : (
                            <span>{exec.status === 'success' ? 'Rule executed' : `Rule ${exec.status}`}</span>
                          )}
                        </Link>
                        {exec.startedAt && (
                          <span className="text-2xs text-content-tertiary shrink-0">
                            {formatRelative(exec.startedAt)}
                          </span>
                        )}
                      </motion.div>
                      {group.showNewDividerAfterIndex === idx && (
                        <div className="flex items-center gap-2 px-2 py-2">
                          <div className="flex-1 h-px bg-accent/20" />
                          <span className="text-[10px] text-accent/60 font-mono">
                            New since last visit
                          </span>
                          <div className="flex-1 h-px bg-accent/20" />
                        </div>
                      )}
                    </div>
                  );
                })}
              </AnimatePresence>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
