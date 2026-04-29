'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { Check, X, Clock, SkipForward } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { Skeleton } from '@/components/ui/skeleton';
import { InlineError } from '@/components/ui/inline-error';
import { formatErrorForUser } from '@/lib/format-error';
import type { Execution } from '@tinyops/shared';

const statusIcons: Record<string, { icon: typeof Check; color: string }> = {
  success: { icon: Check, color: 'text-success' },
  failure: { icon: X, color: 'text-danger' },
  timeout: { icon: Clock, color: 'text-warning' },
  skipped: { icon: SkipForward, color: 'text-content-tertiary' },
};

function formatRelativeTime(value: string | Date): string {
  const diff = Date.now() - new Date(value).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function RecentActivity() {
  const [executions, setExecutions] = useState<Execution[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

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

      {executions.length === 0 ? (
        <p className="text-xs text-content-tertiary py-4 text-center">
          No activity yet — your rules are watching. We&apos;ll show results here as events happen.
        </p>
      ) : (
        <div className="space-y-1">
          <AnimatePresence>
            {executions.map((exec) => {
              const statusConfig = statusIcons[exec.status] ?? statusIcons.skipped;
              const Icon = statusConfig.icon;

              return (
                <motion.div
                  key={exec.id}
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  className="flex items-center gap-3 py-2 px-2 rounded-lg hover:bg-surface-tertiary/50 transition-colors"
                >
                  <Icon className={`h-4 w-4 shrink-0 ${statusConfig.color}`} />
                  <Link
                    href={`/logs?execution=${exec.id}`}
                    className="flex-1 text-xs text-content-secondary truncate hover:text-content-primary transition-colors"
                  >
                    {exec.status === 'success' ? 'Rule executed' : `Rule ${exec.status}`}
                  </Link>
                  {exec.startedAt && (
                    <span className="text-2xs text-content-tertiary shrink-0">
                      {formatRelativeTime(exec.startedAt)}
                    </span>
                  )}
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
