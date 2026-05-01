'use client';

import Link from 'next/link';
import type { UsageSummary } from '@tinyops/shared';

interface PlanLimitBannerProps {
  usage: UsageSummary;
  packId: string;
  context: 'activated' | 'discovery';
  requiredRules?: number;
}

export function PlanLimitBanner({ usage, packId, context, requiredRules = 2 }: PlanLimitBannerProps) {
  const pct = usage.rules.limit > 0 ? usage.rules.used / usage.rules.limit : 0;
  const remaining = usage.rules.limit - usage.rules.used;

  if (context === 'discovery') {
    if (remaining >= requiredRules) return null;
    return (
      <div className="rounded-lg border border-warning/20 bg-warning/5 px-4 py-3">
        <p className="text-sm text-content-secondary">
          This pack requires {requiredRules} rules. You have {Math.max(0, remaining)} remaining on the {usage.plan} plan.
        </p>
        <Link href="/settings/billing" className="text-xs text-accent mt-1 inline-block">
          Upgrade to activate
        </Link>
      </div>
    );
  }

  if (pct < 0.8) return null;

  return (
    <div className="rounded-lg border border-warning/20 bg-warning/5 px-4 py-3">
      <p className="text-sm text-content-secondary">
        You&apos;re using {usage.rules.used} of {usage.rules.limit} rules on the {usage.plan} plan.
        Some checks may be limited.
      </p>
      <Link href="/settings/billing" className="text-xs text-accent mt-1 inline-block">
        Upgrade plan
      </Link>
    </div>
  );
}
