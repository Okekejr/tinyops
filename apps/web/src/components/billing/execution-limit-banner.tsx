'use client';

import { Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { useUpgrade } from '@/hooks/use-upgrade';
import { PLAN_LIMITS } from '@tinyops/shared';

export function ExecutionLimitBanner() {
  const { billingStatus } = useBillingStatus();
  const { upgrade, loading } = useUpgrade();

  if (!billingStatus) return null;

  const { used, limit } = billingStatus.usage.executionsPerDay;
  if (limit === -1 || used < limit) return null;

  const now = new Date();
  const midnightUTC = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  const hoursUntilReset = Math.ceil((midnightUTC.getTime() - now.getTime()) / 3600000);

  return (
    <div className="rounded-xl border border-warning/20 bg-warning/[0.03] p-5">
      <div className="flex items-start gap-3">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-warning/10">
          <Clock className="h-4 w-4 text-warning" />
        </div>
        <div className="flex-1">
          <p className="text-sm font-medium text-content-primary">Daily execution limit reached</p>
          <p className="text-xs text-content-tertiary mt-0.5">
            {used}/{limit} executions used today. Rules will resume when the daily limit resets.
          </p>
          <div className="flex items-center gap-3 mt-3">
            <Button size="sm" onClick={() => upgrade('pro')} loading={loading === 'pro'}>
              Upgrade for {PLAN_LIMITS.pro.maxExecutionsPerDay.toLocaleString()}/day
            </Button>
            <span className="text-2xs text-content-tertiary">Resets in {hoursUntilReset}h</span>
          </div>
        </div>
      </div>
    </div>
  );
}
