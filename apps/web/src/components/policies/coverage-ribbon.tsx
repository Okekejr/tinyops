'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import type { EnforcementGapWindow } from '@tinyops/shared';
import { cn } from '@/lib/utils';

interface CoverageRibbonProps {
  gaps: EnforcementGapWindow[];
  timeRange: { from: string; to: string };
  onGapClick?: (gapId: string) => void;
  loading?: boolean;
  variant?: 'single' | 'multi';
  policyRows?: Array<{ policyId: string; policyName: string; gaps: EnforcementGapWindow[] }>;
}

function formatTickLabel(date: Date, rangeDays: number): string {
  if (rangeDays <= 1) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  if (rangeDays <= 7) {
    return date.toLocaleDateString([], { weekday: 'short', day: 'numeric' });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function getTickPositions(from: Date, to: Date): Date[] {
  const rangeDays = (to.getTime() - from.getTime()) / (24 * 60 * 60 * 1000);
  const ticks: Date[] = [];

  let intervalMs: number;
  if (rangeDays <= 1) {
    intervalMs = 4 * 60 * 60 * 1000;
  } else if (rangeDays <= 7) {
    intervalMs = 24 * 60 * 60 * 1000;
  } else if (rangeDays <= 30) {
    intervalMs = 7 * 24 * 60 * 60 * 1000;
  } else {
    intervalMs = Math.ceil(rangeDays / 6) * 24 * 60 * 60 * 1000;
  }

  let current = new Date(Math.ceil(from.getTime() / intervalMs) * intervalMs);
  while (current < to) {
    ticks.push(new Date(current));
    current = new Date(current.getTime() + intervalMs);
  }

  return ticks;
}

function RibbonSegment({
  gap,
  startPercent,
  widthPercent,
  onClick,
  isOngoing,
}: {
  gap: EnforcementGapWindow;
  startPercent: number;
  widthPercent: number;
  onClick?: () => void;
  isOngoing: boolean;
}) {
  const prefersReduced = useReducedMotion();

  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    e.currentTarget.style.setProperty('--glow-x', `${x}%`);
    e.currentTarget.style.setProperty('--glow-y', `${y}%`);
  }, []);

  const minWidth = typeof window !== 'undefined' && window.innerWidth < 768 ? 44 : 8;
  const actualWidth = Math.max(widthPercent, minWidth / 10);

  return (
    <motion.div
      layout
      layoutId={`gap-${gap.id}`}
      transition={{ duration: 0.3, ease: [0.4, 0, 0.2, 1] }}
      role="button"
      tabIndex={0}
      aria-label={`Gap: ${Math.round(gap.durationMs / 60000)} minutes, ${gap.cause}, ${gap.affectedPRCount} PRs affected`}
      data-gap-id={gap.id}
      className={cn(
        'absolute top-0 h-full cursor-pointer',
        'bg-status-warning/15 border-y-2 border-status-warning/40',
        'hover:scale-y-[1.15] transition-transform duration-200',
        'focus-visible:ring-2 focus-visible:ring-status-warning/60 focus-visible:outline-none',
        '[background-image:repeating-linear-gradient(45deg,transparent,transparent_3px,hsl(var(--status-warning)/0.08)_3px,hsl(var(--status-warning)/0.08)_4px)]',
      )}
      style={{
        left: `${startPercent}%`,
        width: `${actualWidth}%`,
        minWidth: `${minWidth}px`,
        background: `radial-gradient(circle at var(--glow-x, 50%) var(--glow-y, 50%), hsl(var(--status-warning) / 0.15), transparent 60%)`,
      }}
      onMouseMove={handleMouseMove}
      onClick={onClick}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onClick?.(); }}
    >
      {isOngoing && !prefersReduced && (
        <motion.div
          className="absolute right-0 top-0 h-full w-1 bg-status-warning/70"
          animate={{ opacity: [0.7, 1, 0.7] }}
          transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut' }}
        />
      )}
      {isOngoing && prefersReduced && (
        <span className="absolute right-1 top-1/2 -translate-y-1/2 text-[9px] font-mono text-status-warning font-bold">
          LIVE
        </span>
      )}
    </motion.div>
  );
}

export function CoverageRibbon({
  gaps,
  timeRange,
  onGapClick,
  loading,
  variant = 'single',
  policyRows,
}: CoverageRibbonProps) {
  const prefersReduced = useReducedMotion();
  const containerRef = useRef<HTMLDivElement>(null);
  const [hasAnimated, setHasAnimated] = useState(false);

  const from = useMemo(() => new Date(timeRange.from), [timeRange.from]);
  const to = useMemo(() => new Date(timeRange.to), [timeRange.to]);
  const totalMs = to.getTime() - from.getTime();
  const rangeDays = totalMs / (24 * 60 * 60 * 1000);

  const ticks = useMemo(() => getTickPositions(from, to), [from, to]);

  const currentTimePercent = useMemo(() => {
    const now = Date.now();
    if (now < from.getTime()) return 0;
    if (now > to.getTime()) return 100;
    return ((now - from.getTime()) / totalMs) * 100;
  }, [from, to, totalMs]);

  const showCurrentTime = Date.now() >= from.getTime() && Date.now() <= to.getTime();

  if (loading) {
    return <div className="h-[72px] w-full animate-pulse rounded-xl bg-surface-secondary/50" />;
  }

  if (variant === 'multi' && policyRows) {
    const isCompact = policyRows.length > 4;
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary/30 overflow-hidden">
        <div className="relative">
          {policyRows.map((row) => (
            <div key={row.policyId} className={cn('relative', isCompact ? 'h-3' : 'h-8')}>
              {!isCompact && (
                <span className="absolute left-2 top-1/2 -translate-y-1/2 text-2xs text-content-tertiary truncate max-w-[120px] z-10">
                  {row.policyName}
                </span>
              )}
              <div className="absolute inset-0 bg-accent/[0.04]">
                {row.gaps.map((gap) => {
                  const start = ((new Date(gap.startedAt).getTime() - from.getTime()) / totalMs) * 100;
                  const end = gap.endedAt ? new Date(gap.endedAt).getTime() : Date.now();
                  const width = ((end - new Date(gap.startedAt).getTime()) / totalMs) * 100;
                  return (
                    <RibbonSegment
                      key={gap.id}
                      gap={gap}
                      startPercent={Math.max(0, start)}
                      widthPercent={Math.min(100 - start, width)}
                      onClick={() => onGapClick?.(gap.id)}
                      isOngoing={gap.endedAt === null}
                    />
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        <TimeAxis ticks={ticks} from={from} totalMs={totalMs} rangeDays={rangeDays} />
      </div>
    );
  }

  return (
    <motion.div
      ref={containerRef}
      className="relative h-[72px] rounded-xl border border-edge bg-surface-secondary/30 overflow-hidden"
      initial={!prefersReduced ? { clipPath: 'inset(0 100% 0 0)' } : { opacity: 0 }}
      animate={!prefersReduced ? { clipPath: 'inset(0 0% 0 0)' } : { opacity: 1 }}
      transition={!prefersReduced ? { duration: 0.4, ease: [0.25, 0.46, 0.45, 0.94] } : { duration: 0.3 }}
      onAnimationComplete={() => setHasAnimated(true)}
      role="img"
      aria-label={`Coverage ribbon: ${gaps.length} gap${gaps.length !== 1 ? 's' : ''} in the selected time range`}
    >
      <div className="relative h-[48px] bg-accent/[0.04]">
        {gaps.map((gap) => {
          const start = ((new Date(gap.startedAt).getTime() - from.getTime()) / totalMs) * 100;
          const end = gap.endedAt ? new Date(gap.endedAt).getTime() : Date.now();
          const width = ((end - new Date(gap.startedAt).getTime()) / totalMs) * 100;

          return (
            <RibbonSegment
              key={gap.id}
              gap={gap}
              startPercent={Math.max(0, start)}
              widthPercent={Math.min(100 - start, width)}
              onClick={() => onGapClick?.(gap.id)}
              isOngoing={gap.endedAt === null}
            />
          );
        })}

        {showCurrentTime && (
          <motion.div
            className="absolute top-0 h-full w-px bg-content-primary/30"
            style={{ left: `${currentTimePercent}%` }}
            animate={!prefersReduced ? { opacity: [0.7, 1, 0.7] } : undefined}
            transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut' }}
          />
        )}
      </div>

      <TimeAxis ticks={ticks} from={from} totalMs={totalMs} rangeDays={rangeDays} />
    </motion.div>
  );
}

function TimeAxis({ ticks, from, totalMs, rangeDays }: { ticks: Date[]; from: Date; totalMs: number; rangeDays: number }) {
  return (
    <div className="relative h-[24px] border-t border-edge/50">
      {ticks.map((tick) => {
        const percent = ((tick.getTime() - from.getTime()) / totalMs) * 100;
        return (
          <div key={tick.toISOString()} className="absolute top-0 flex flex-col items-center" style={{ left: `${percent}%` }}>
            <div className="h-1.5 w-px bg-content-tertiary/40" />
            <span className="text-2xs font-mono text-content-tertiary whitespace-nowrap mt-0.5">
              {formatTickLabel(tick, rangeDays)}
            </span>
          </div>
        );
      })}
    </div>
  );
}
