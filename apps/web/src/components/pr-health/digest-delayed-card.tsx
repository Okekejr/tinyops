'use client';

import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Clock, ExternalLink } from 'lucide-react';
import { StatusPulse } from '@/components/ui/status-pulse';

interface DigestDelayedCardProps {
  startedAt: string;
  lastDigestUrl?: string;
}

export function DigestDelayedCard({ startedAt, lastDigestUrl }: DigestDelayedCardProps) {
  const prefersReducedMotion = useReducedMotion();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const interval = setInterval(() => setTick((t) => t + 1), 30_000);
    return () => clearInterval(interval);
  }, []);

  const rawElapsed = Math.floor((Date.now() - new Date(startedAt).getTime()) / 60_000);
  const elapsed = Number.isNaN(rawElapsed) ? 0 : rawElapsed;
  const isLong = elapsed > 5;

  void tick;

  return (
    <motion.div
      role="status"
      aria-live="polite"
      initial={prefersReducedMotion ? {} : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.2 }}
      className={`rounded-xl border px-4 py-3 ${
        isLong
          ? 'border-warning/20 bg-warning/[0.03]'
          : 'border-edge/30 bg-surface-secondary/30'
      }`}
    >
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex items-center gap-1.5 shrink-0">
          <StatusPulse status={isLong ? 'warning' : 'inactive'} size="sm" />
          <Clock className={`h-4 w-4 ${isLong ? 'text-warning' : 'text-content-tertiary'}`} />
        </div>
        <div className="flex-1 space-y-1">
          <p className="text-sm font-medium text-content-primary">
            {isLong ? 'Digest preparation is taking longer than expected' : 'Your digest is still being prepared'}
          </p>
          <p className="text-2xs text-content-tertiary">
            {isLong
              ? "We'll email you when it's ready. You can view individual PR health scores on each repository."
              : `Large repositories take longer to analyze. Started ${elapsed} min ago.`}
          </p>
          {lastDigestUrl && (
            <a
              href={lastDigestUrl}
              aria-label="View last digest (opens current PR health)"
              className="inline-flex items-center gap-1 text-2xs text-accent hover:text-accent-hover transition-colors mt-1"
            >
              View last digest <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>
    </motion.div>
  );
}
