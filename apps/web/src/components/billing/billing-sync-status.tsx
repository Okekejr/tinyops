'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { apiClient } from '@/lib/api-client';
import { formatRelativeFromEpoch } from '@/lib/format-time';
import { Tooltip } from '@/components/ui/tooltip';

export function BillingSyncStatus() {
  const [lastProcessed, setLastProcessed] = useState<number | null | undefined>(undefined);

  useEffect(() => {
    apiClient.getWebhookStatus()
      .then((res) => setLastProcessed(res.lastProcessedAt))
      .catch(() => setLastProcessed(null));
  }, []);

  if (lastProcessed === undefined) return null;
  if (lastProcessed === null) return null;

  const isStale = Date.now() - lastProcessed > 48 * 60 * 60 * 1000;
  const timeLabel = formatRelativeFromEpoch(lastProcessed);

  const indicator = (
    <motion.div
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      className="flex items-center gap-2 text-2xs text-content-tertiary"
    >
      <div className={`h-1.5 w-1.5 rounded-full flex-shrink-0 ${isStale ? 'bg-warning' : 'bg-success'}`} />
      <span>
        Last Stripe event: {timeLabel ?? 'unknown'}
      </span>
    </motion.div>
  );

  if (isStale) {
    return (
      <AnimatePresence>
        <Tooltip
          content="We haven't received updates from your payment provider recently. This is normal if no billing changes occurred. Use Sync with Stripe below if your plan seems incorrect."
          side="bottom"
        >
          {indicator}
        </Tooltip>
      </AnimatePresence>
    );
  }

  return <AnimatePresence>{indicator}</AnimatePresence>;
}
