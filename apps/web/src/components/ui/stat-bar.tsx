'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { presets } from '@/components/ui/motion';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

interface Stat {
  label: string;
  value: number | string;
  variant?: 'default' | 'success' | 'warning' | 'danger';
}

interface StatBarProps {
  stats: Stat[];
  loading?: boolean;
  className?: string;
}

const variantStyles = {
  default: { value: 'text-content-primary', dot: 'bg-content-tertiary' },
  success: { value: 'text-success', dot: 'bg-success' },
  warning: { value: 'text-warning', dot: 'bg-warning' },
  danger: { value: 'text-danger', dot: 'bg-danger' },
} as const;

export function StatBar({ stats, loading, className }: StatBarProps) {
  const prefersReducedMotion = useReducedMotion();

  if (loading) {
    return (
      <div className={cn('rounded-xl border border-edge bg-surface-secondary/30 px-6 py-4', className)}>
        <div className="flex flex-col sm:flex-row gap-4 sm:gap-0">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="flex flex-col gap-1.5 sm:pr-6 sm:border-r sm:border-edge last:border-0 last:pr-0 pb-3 sm:pb-0 border-b sm:border-b-0 border-edge last:border-b-0 last:pb-0 sm:pl-6 first:pl-0">
              <Skeleton className="h-7 w-12" />
              <Skeleton className="h-3 w-16" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (stats.length === 0) return null;

  const Wrapper = prefersReducedMotion ? 'div' : motion.div;
  const wrapperProps = prefersReducedMotion
    ? {}
    : { initial: presets.fadeIn.initial, animate: presets.fadeIn.animate, transition: presets.fadeIn.transition };

  return (
    <Wrapper
      {...wrapperProps}
      aria-live="polite"
      aria-atomic="true"
      className={cn('rounded-xl border border-edge bg-surface-secondary/30 px-6 py-4', className)}
    >
      <div className="flex flex-col sm:flex-row">
        {stats.map((stat, i) => {
          const variant = stat.variant ?? 'default';
          const styles = variantStyles[variant];
          const showDot = variant !== 'default';

          return (
            <div
              key={stat.label}
              className={cn(
                'flex flex-col',
                i > 0 && 'sm:pl-6 sm:border-l sm:border-edge',
                i < stats.length - 1 && 'sm:pr-6 pb-3 sm:pb-0 border-b sm:border-b-0 border-edge mb-3 sm:mb-0',
              )}
            >
              <div className="flex items-center gap-1.5">
                {showDot && (
                  <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', styles.dot)} />
                )}
                <span className={cn('text-2xl font-semibold font-mono', styles.value)}>
                  {stat.value}
                </span>
              </div>
              <span className="text-2xs uppercase tracking-wider text-content-tertiary mt-0.5">
                {stat.label}
              </span>
            </div>
          );
        })}
      </div>
    </Wrapper>
  );
}
