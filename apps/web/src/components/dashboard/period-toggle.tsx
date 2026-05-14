'use client';

import { useId } from 'react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';

export type Period = '24h' | '7d' | '30d';

interface PeriodToggleProps {
  value: Period;
  onChange: (v: Period) => void;
  periods?: Period[];
  controlsId?: string;
  animate?: boolean;
}

const DEFAULT_PERIODS: Period[] = ['24h', '7d', '30d'];

export function PeriodToggle({
  value,
  onChange,
  periods = DEFAULT_PERIODS,
  controlsId,
  animate,
}: PeriodToggleProps) {
  const id = useId();
  const layoutId = `period-indicator-${id}`;

  return (
    <div
      className="flex items-center gap-0.5 rounded-full bg-surface-secondary p-0.5 border border-edge/50"
      role="group"
      aria-label="Time range"
      {...(controlsId ? { 'aria-controls': controlsId } : {})}
    >
      {periods.map((p) => {
        const isActive = value === p;
        return (
          <button
            key={p}
            onClick={() => onChange(p)}
            aria-pressed={isActive}
            className={cn(
              'relative px-2.5 py-1 text-xs font-mono rounded-full',
              'transition-[color] duration-[var(--duration-card)]',
              isActive
                ? 'text-content-primary'
                : 'text-content-tertiary hover:text-content-secondary',
            )}
          >
            {isActive && (
              <motion.div
                layoutId={layoutId}
                className="absolute inset-0 rounded-full bg-surface-elevated border border-edge"
                transition={
                  animate !== false
                    ? { type: 'spring', bounce: 0.15, duration: 0.4 }
                    : { duration: 0 }
                }
              />
            )}
            <span className="relative z-10">{p}</span>
          </button>
        );
      })}
    </div>
  );
}
