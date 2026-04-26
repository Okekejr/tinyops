'use client';

import { motion } from 'framer-motion';
import Link from 'next/link';
import type { UsageSummary } from '@tinyops/shared';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

interface UsageBarsProps {
  usage: UsageSummary;
  loading?: boolean;
}

interface BarConfig {
  label: string;
  used: number;
  limit: number;
}

function getBarColor(percent: number): string {
  if (percent >= 90) return 'bg-danger';
  if (percent >= 70) return 'bg-warning';
  return 'bg-accent';
}

function UsageBar({ label, used, limit }: BarConfig) {
  const isUnlimited = limit === -1;
  const percent = isUnlimited ? 0 : limit > 0 ? Math.min((used / limit) * 100, 100) : 0;
  const atLimit = !isUnlimited && used >= limit;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-content-secondary">{label}</span>
        {isUnlimited ? (
          <span className="text-xs text-accent font-mono">Unlimited</span>
        ) : (
          <span className="text-xs text-content-tertiary font-mono">
            {used.toLocaleString()} / {limit.toLocaleString()}
          </span>
        )}
      </div>
      {!isUnlimited && (
        <>
          <div className="h-2 rounded-full bg-surface-tertiary overflow-hidden">
            <motion.div
              className={cn(
                'h-full rounded-full',
                getBarColor(percent),
                atLimit && 'animate-pulse',
              )}
              initial={{ width: 0 }}
              animate={{ width: `${percent}%` }}
              transition={{ duration: 0.4, type: 'spring', damping: 15 }}
              role="progressbar"
              aria-valuenow={used}
              aria-valuemin={0}
              aria-valuemax={limit}
              aria-label={`${label}: ${used} of ${limit} used`}
            />
          </div>
          {atLimit && (
            <div className="flex items-center gap-2">
              <Badge variant="warning">Limit reached</Badge>
              <Link
                href="/pricing"
                className="text-2xs text-accent hover:text-accent-muted transition-colors"
              >
                Upgrade
              </Link>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function UsageBars({ usage, loading }: UsageBarsProps) {
  if (loading) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5 space-y-6">
        <Skeleton className="h-5 w-28" />
        {[1, 2, 3].map((i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-2 w-full rounded-full" />
          </div>
        ))}
      </div>
    );
  }

  const bars: BarConfig[] = [
    { label: 'Rules', used: usage.rules.used, limit: usage.rules.limit },
    { label: 'Executions Today', used: usage.executionsToday.used, limit: usage.executionsToday.limit },
    { label: 'Integrations', used: usage.integrations.used, limit: usage.integrations.limit },
  ];

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary p-5">
      <p className="text-xs font-medium uppercase tracking-wider text-content-tertiary mb-5">
        Usage &amp; Limits
      </p>
      <div className="space-y-5">
        {bars.map((bar) => (
          <UsageBar key={bar.label} {...bar} />
        ))}
      </div>
      <div className="mt-4 pt-4 border-t border-edge">
        <p className="text-2xs text-content-tertiary capitalize">{usage.plan} plan</p>
      </div>
    </div>
  );
}
