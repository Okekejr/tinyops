'use client';

import Link from 'next/link';
import { CheckCircle2, XCircle, AlertTriangle, Clock } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { formatRelativeTime } from '@/lib/format-relative-time';
import type { PackEvent } from '@tinyops/shared';

const MAX_VISIBLE = 10;

interface AlertHistoryProps {
  events: PackEvent[];
  loading?: boolean;
}

const statusConfig = {
  success: { icon: CheckCircle2, color: 'text-success' },
  failure: { icon: XCircle, color: 'text-danger' },
  skipped: { icon: AlertTriangle, color: 'text-warning' },
  timeout: { icon: Clock, color: 'text-warning' },
} as const;

export function AlertHistory({ events, loading }: AlertHistoryProps) {
  if (loading) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5">
        <Skeleton className="h-5 w-32 mb-4" />
        {[1, 2, 3].map((i) => (
          <div key={i} className="flex items-center gap-3 py-2">
            <Skeleton className="h-4 w-4 rounded-full" />
            <Skeleton className="h-3 w-40" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary p-5">
      <p className="text-xs font-medium uppercase tracking-wider text-content-tertiary mb-4">
        Recent Alerts
      </p>

      {events.length === 0 ? (
        <p className="text-sm text-content-tertiary py-4 text-center">
          No alerts this period. Cost Guard is watching.
        </p>
      ) : (
        <div className="space-y-1.5 max-h-[280px] overflow-y-auto">
          {events.slice(0, MAX_VISIBLE).map((event) => {
            const config = statusConfig[event.status] ?? statusConfig.success;
            const Icon = config.icon;
            return (
              <div key={event.id} className="flex items-start gap-2.5 py-1.5">
                <Icon className={cn('h-3.5 w-3.5 shrink-0 mt-0.5', config.color)} />
                <div className="flex-1 min-w-0">
                  <p className="text-xs text-content-primary truncate">{event.ruleName}</p>
                  <p className="text-2xs text-content-tertiary truncate">{event.detail}</p>
                </div>
                <span className="text-2xs text-content-tertiary shrink-0">
                  {formatRelativeTime(event.triggeredAt)}
                </span>
              </div>
            );
          })}
          {events.length > MAX_VISIBLE && (
            <Link
              href="/logs?status=failure"
              className="block text-center py-2 text-2xs text-accent/80 hover:text-accent transition-colors"
            >
              View all {events.length} alerts in activity log
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
