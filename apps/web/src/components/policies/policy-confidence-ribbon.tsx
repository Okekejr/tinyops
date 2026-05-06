'use client';

import { motion } from 'framer-motion';
import { HelpCircle } from 'lucide-react';
import type { EnforcementSegment } from '@tinyops/shared';

interface PolicyConfidenceRibbonProps {
  confidence: number | null;
  segments: EnforcementSegment[];
  errors: number;
  timeouts: number;
  lastHealthyEval: string | null;
  totalAttempts: number;
}

const STATUS_COLORS: Record<string, string> = {
  evaluated: 'bg-emerald-500',
  error: 'bg-red-500',
  timeout: 'bg-amber-500',
  circuit_breaker_skip: 'bg-red-500',
};

export function PolicyConfidenceRibbon({
  confidence,
  segments,
  totalAttempts,
}: PolicyConfidenceRibbonProps) {
  if (totalAttempts === 0) {
    return (
      <div className="flex items-center gap-2 text-2xs text-content-tertiary">
        <span>No recent evaluations</span>
      </div>
    );
  }

  if (totalAttempts > 0 && totalAttempts < 5) {
    return (
      <div className="flex items-center gap-2 text-2xs text-content-tertiary">
        <div className="flex gap-px">
          {segments.slice(0, 50).map((seg, i) => (
            <div
              key={i}
              className={`h-1.5 w-1 rounded-sm ${STATUS_COLORS[seg.status] ?? 'bg-content-tertiary'}`}
            />
          ))}
        </div>
        <span>Still warming up</span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <div
        className="flex gap-px flex-1"
        role="meter"
        aria-valuenow={confidence ?? 0}
        aria-valuetext={confidence !== null ? `${confidence}% confidence` : 'No data'}
      >
        {segments.slice(0, 50).map((seg, i) => (
          <motion.div
            key={i}
            className={`h-1.5 w-1 rounded-sm ${STATUS_COLORS[seg.status] ?? 'bg-content-tertiary'}`}
            whileHover={{ scaleY: 1.5 }}
            transition={{ duration: 0.1 }}
            title={`${seg.status} — ${new Date(seg.evaluatedAt).toLocaleTimeString()}`}
          />
        ))}
      </div>
      {confidence !== null && (
        <span className="text-xs font-mono text-content-tertiary">{confidence}%</span>
      )}
      <div className="group relative">
        <HelpCircle className="h-3.5 w-3.5 text-content-tertiary" />
        <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1 px-2 py-1 rounded bg-surface-elevated border border-edge text-2xs text-content-secondary whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none z-10">
          Shows how reliably this policy evaluates. 100% = every PR checked.
        </div>
      </div>
    </div>
  );
}
