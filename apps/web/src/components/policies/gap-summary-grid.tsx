'use client';

import { useEffect } from 'react';
import { motion, useMotionValue, useTransform, animate, useReducedMotion } from 'framer-motion';
import type { GapSummary } from '@tinyops/shared';
import { presets } from '@/components/ui/motion';
import { formatDuration } from '@/lib/format-duration';
import { cn } from '@/lib/utils';

interface GapSummaryGridProps {
  summary: GapSummary;
  loading?: boolean;
  showPoliciesAffected?: boolean;
}

function AnimatedNumber({ value, format }: { value: number; format?: (v: number) => string }) {
  const prefersReduced = useReducedMotion();
  const count = useMotionValue(0);
  const rounded = useTransform(count, (v) => {
    const n = Math.round(v);
    return format ? format(n) : n.toString();
  });

  useEffect(() => {
    if (prefersReduced) {
      count.set(value);
      return;
    }
    const controls = animate(count, value, {
      duration: 0.8,
      ease: [0.25, 0.46, 0.45, 0.94],
    });
    return controls.stop;
  }, [value, count, prefersReduced]);

  return <motion.span>{rounded}</motion.span>;
}

function StatCard({ label, value, suffix, loading, format }: {
  label: string;
  value: number;
  suffix?: string;
  loading?: boolean;
  format?: (v: number) => string;
}) {
  if (loading) {
    return <div className="h-[80px] animate-pulse rounded-xl bg-surface-secondary/50" />;
  }

  return (
    <motion.div
      {...presets.dashboardBlur}
      className="rounded-xl border border-edge bg-surface-secondary/30 p-4 flex flex-col justify-between min-h-[80px]"
    >
      <span className="text-2xs font-medium text-content-tertiary uppercase tracking-wide">{label}</span>
      <div className="mt-1">
        <span className="text-2xl font-semibold text-content-primary">
          <AnimatedNumber value={value} format={format} />
        </span>
        {suffix && (
          <span className="ml-1.5 text-xs text-content-tertiary">{suffix}</span>
        )}
      </div>
    </motion.div>
  );
}

export function GapSummaryGrid({ summary, loading, showPoliciesAffected }: GapSummaryGridProps) {
  return (
    <div className={cn(
      'grid gap-3',
      showPoliciesAffected ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3',
    )}>
      <StatCard
        label="Total gaps"
        value={summary.totalGaps}
        suffix="in selected range"
        loading={loading}
      />
      <StatCard
        label="Gap time"
        value={summary.totalGapDurationMs}
        suffix="cumulative"
        loading={loading}
        format={(ms) => formatDuration(ms)}
      />
      <StatCard
        label="Affected PRs"
        value={summary.totalAffectedPRs}
        suffix={`${summary.unresolvedPRs} unresolved`}
        loading={loading}
      />
      {showPoliciesAffected && (
        <StatCard
          label="Policies affected"
          value={summary.policiesAffected}
          loading={loading}
        />
      )}
    </div>
  );
}
