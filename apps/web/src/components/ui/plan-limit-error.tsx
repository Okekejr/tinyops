'use client';

import { TrendingUp } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { capitalize } from '@/lib/utils';

interface PlanLimitErrorProps {
  resource: string;
  current: number;
  limit: number;
  upgradeHref?: string;
  manageHref?: string;
  manageLabel?: string;
  isMaxPlan?: boolean;
  compact?: boolean;
  nextTierName?: string;
  nextTierLimit?: number | string;
  alternativeAction?: { label: string; href: string };
}

export function PlanLimitError({
  resource,
  current,
  limit,
  upgradeHref = '/settings?tab=billing&reason=limit',
  manageHref,
  manageLabel,
  isMaxPlan = false,
  compact = false,
  nextTierName,
  nextTierLimit,
  alternativeAction,
}: PlanLimitErrorProps) {
  const pct = Math.min((current / limit) * 100, 100);
  const label = capitalize(resource);

  if (compact) {
    return (
      <div role="alert" className="flex items-center gap-2 text-xs text-warning">
        <TrendingUp className="h-3.5 w-3.5" />
        <span>{label} limit reached ({current}/{limit}).</span>
      </div>
    );
  }

  return (
    <div role="alert" className="rounded-xl border border-warning/20 bg-warning/5 p-5">
      <div className="flex items-start gap-3">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-warning/10">
          <TrendingUp className="h-4 w-4 text-warning" />
        </div>
        <div className="flex-1 space-y-3">
          <div>
            <p className="text-sm font-medium text-content-primary">
              {label} limit reached
            </p>
            <p className="text-xs text-content-tertiary mt-0.5">
              Your plan allows {limit} {resource}. You&apos;re using {current}/{limit}.
              {nextTierName && nextTierLimit != null && (
                <> {capitalize(nextTierName)} gives you {nextTierLimit === -1 ? 'unlimited' : nextTierLimit} {resource}.</>
              )}
            </p>
          </div>
          <div
            role="progressbar"
            aria-valuenow={current}
            aria-valuemin={0}
            aria-valuemax={limit}
            aria-label={`${current} of ${limit} ${resource} used`}
            className="h-1.5 w-full rounded-full bg-surface-tertiary overflow-hidden"
          >
            <div className="h-full rounded-full bg-warning" style={{ width: `${pct}%` }} />
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            {isMaxPlan ? (
              <Link href="/settings?tab=billing">
                <Button size="sm">Contact us</Button>
              </Link>
            ) : (
              <Link href={upgradeHref}>
                <Button size="sm">Upgrade plan</Button>
              </Link>
            )}
            {manageHref && (
              <Link href={manageHref}>
                <Button variant="ghost" size="sm">{manageLabel ?? `Manage ${resource}`}</Button>
              </Link>
            )}
            {alternativeAction && (
              <Link href={alternativeAction.href}>
                <Button variant="ghost" size="sm">{alternativeAction.label}</Button>
              </Link>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
