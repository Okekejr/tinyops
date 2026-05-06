'use client';

import { CreditCard } from 'lucide-react';
import Link from 'next/link';

interface SubscriptionRestorationCardProps {
  plan: string;
  deletionCancelledAt?: string | null;
}

export function SubscriptionRestorationCard({
  plan,
  deletionCancelledAt,
}: SubscriptionRestorationCardProps) {
  if (plan !== 'free') return null;
  if (!deletionCancelledAt) return null;

  const cancelledAt = new Date(deletionCancelledAt).getTime();
  const daysSinceCancellation = (Date.now() - cancelledAt) / (1000 * 60 * 60 * 24);
  if (daysSinceCancellation > 30) return null;

  return (
    <div className="rounded-xl border border-accent/20 bg-accent/[0.02] p-4">
      <div className="flex items-start gap-3">
        <CreditCard className="h-5 w-5 text-accent shrink-0 mt-0.5" />
        <div className="flex-1">
          <h4 className="text-sm font-medium text-content-primary mb-1">
            Subscription cancelled
          </h4>
          <p className="text-xs text-content-tertiary mb-3">
            Your subscription was cancelled during the deletion process. Reactivate to restore your Pro plan and all its features.
          </p>
          <Link
            href="/settings?tab=billing"
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent/90 transition-colors"
          >
            Reactivate Subscription
          </Link>
        </div>
      </div>
    </div>
  );
}
