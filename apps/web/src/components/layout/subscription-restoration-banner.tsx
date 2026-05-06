'use client';

import { useState, useEffect } from 'react';
import { CreditCard, X } from 'lucide-react';
import Link from 'next/link';

interface SubscriptionRestorationBannerProps {
  plan: string;
  deletionCancelledAt?: string | null;
}

const DISMISS_KEY = 'tinyops:sub-restore-dismissed';
const DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function SubscriptionRestorationBanner({
  plan,
  deletionCancelledAt,
}: SubscriptionRestorationBannerProps) {
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const stored = localStorage.getItem(DISMISS_KEY);
    if (stored) {
      const ts = parseInt(stored, 10);
      if (Date.now() - ts < DISMISS_TTL_MS) {
        setDismissed(true);
        return;
      }
      localStorage.removeItem(DISMISS_KEY);
    }
    setDismissed(false);
  }, []);

  if (plan !== 'free') return null;
  if (!deletionCancelledAt) return null;

  const cancelledAt = new Date(deletionCancelledAt).getTime();
  const daysSinceCancellation = (Date.now() - cancelledAt) / (1000 * 60 * 60 * 24);
  if (daysSinceCancellation > 30) return null;

  if (dismissed) return null;

  const handleDismiss = () => {
    setDismissed(true);
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
  };

  return (
    <div className="flex items-center gap-2 px-4 py-2 bg-accent/5 border-b border-accent/10 text-xs">
      <CreditCard className="h-3.5 w-3.5 text-accent shrink-0" />
      <p className="flex-1 text-content-secondary">
        Your subscription was cancelled during deletion. Reactivate to keep Pro features.
      </p>
      <Link
        href="/settings?tab=billing"
        className="text-2xs font-medium text-accent hover:text-accent/80 whitespace-nowrap transition-colors"
      >
        Reactivate Subscription
      </Link>
      <button
        onClick={handleDismiss}
        className="p-0.5 hover:bg-surface-tertiary rounded transition-colors"
        aria-label="Dismiss"
      >
        <X className="h-3.5 w-3.5 text-content-tertiary" />
      </button>
    </div>
  );
}
