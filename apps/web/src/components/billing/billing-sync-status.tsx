'use client';

import { motion } from 'framer-motion';
import { usePoll } from '@/hooks/use-poll';
import { apiClient } from '@/lib/api-client';
import { formatRelativeFromEpoch } from '@/lib/format-time';
import { Tooltip } from '@/components/ui/tooltip';
import type { BillingWebhookStatus } from '@tinyops/shared';

interface Props {
  billingInterval?: 'month' | 'year' | null;
}

export function BillingSyncStatus({ billingInterval }: Props) {
  const { data } = usePoll<BillingWebhookStatus>(
    () => apiClient.getWebhookStatus(),
    60_000,
  );

  if (!data) return null;

  const lastProcessed = data.lastProcessedAt;

  const staleThresholdMs = billingInterval === 'year'
    ? 370 * 24 * 60 * 60 * 1000
    : billingInterval === 'month'
      ? 35 * 24 * 60 * 60 * 1000
      : 7 * 24 * 60 * 60 * 1000;

  const handleClick = () => {
    const activitySection = document.getElementById('billing-activity');
    activitySection?.scrollIntoView({ behavior: 'smooth' });
  };

  if (lastProcessed === null) {
    return (
      <motion.button
        type="button"
        onClick={handleClick}
        initial={{ opacity: 0, height: 0 }}
        animate={{ opacity: 1, height: 'auto' }}
        className="flex items-center gap-2 text-2xs text-content-tertiary hover:opacity-80 transition-opacity"
        role="status"
        aria-live="polite"
      >
        <div className="h-1.5 w-1.5 rounded-full flex-shrink-0 bg-content-tertiary/50" />
        <span>Billing connected — waiting for first sync event</span>
      </motion.button>
    );
  }

  const isStale = Date.now() - lastProcessed > staleThresholdMs;
  const timeLabel = formatRelativeFromEpoch(lastProcessed);

  const indicator = (
    <motion.button
      type="button"
      onClick={handleClick}
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      className="flex items-center gap-2 text-2xs text-content-tertiary hover:opacity-80 transition-opacity"
      role="status"
      aria-live="polite"
    >
      <div className={`h-1.5 w-1.5 rounded-full flex-shrink-0 ${isStale ? 'bg-warning' : 'bg-success'}`} />
      <span>Last Stripe event: {timeLabel ?? 'unknown'}</span>
    </motion.button>
  );

  if (isStale) {
    return (
      <Tooltip
        content="No recent billing activity. This is normal if no billing changes occurred. Use Sync with Stripe below if your plan seems incorrect."
        side="bottom"
      >
        {indicator}
      </Tooltip>
    );
  }

  return indicator;
}
