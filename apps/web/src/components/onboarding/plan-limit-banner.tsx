'use client';

import Link from 'next/link';
import { AlertCircle } from 'lucide-react';

interface PlanLimitBannerProps {
  missingOptionalIntegrations: string[];
}

export function PlanLimitBanner({ missingOptionalIntegrations }: PlanLimitBannerProps) {
  if (missingOptionalIntegrations.length === 0) return null;

  const providers = missingOptionalIntegrations.join(', ');

  return (
    <div className="rounded-xl border border-accent/20 bg-accent/5 p-4 flex items-start gap-3">
      <AlertCircle className="h-4 w-4 text-accent shrink-0 mt-0.5" />
      <div className="flex-1">
        <p className="text-sm text-content-secondary">
          Connect {providers} to unlock additional monitoring rules.
        </p>
        <p className="text-xs text-content-tertiary mt-1">
          Your core rules will still be activated without it.
        </p>
      </div>
      <Link
        href="/integrations"
        className="text-xs text-accent hover:text-accent-muted transition-colors shrink-0 mt-0.5"
      >
        Manage integrations &rarr;
      </Link>
    </div>
  );
}
