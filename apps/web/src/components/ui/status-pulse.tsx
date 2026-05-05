'use client';

import { cn } from '@/lib/utils';

interface StatusPulseProps {
  status: 'active' | 'warning' | 'critical' | 'inactive';
  size?: 'sm' | 'md';
  label?: string;
}

const statusColors = {
  active: 'bg-success',
  warning: 'bg-warning',
  critical: 'bg-danger',
  inactive: 'bg-content-tertiary',
} as const;

const pulseColors = {
  active: 'shadow-[0_0_0_0_rgba(var(--emerald-3)/0.7)]',
  warning: 'shadow-[0_0_0_0_rgba(var(--amber-3)/0.7)]',
  critical: 'shadow-[0_0_0_0_rgba(var(--red-3)/0.7)]',
  inactive: '',
} as const;

export function StatusPulse({ status, size = 'sm', label }: StatusPulseProps) {
  const dotSize = size === 'sm' ? 'h-2 w-2' : 'h-2.5 w-2.5';
  const pulseAnimation = status === 'critical'
    ? 'motion-safe:animate-danger-pulse will-change-[box-shadow]'
    : 'motion-safe:animate-pulse';

  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        className={cn(
          'rounded-full',
          dotSize,
          statusColors[status],
          status !== 'inactive' && pulseColors[status],
          status !== 'inactive' && pulseAnimation,
        )}
      />
      {label && (
        <span className="text-2xs text-content-tertiary">{label}</span>
      )}
    </span>
  );
}
