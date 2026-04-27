'use client';

import { cn } from '@/lib/utils';

const LEVEL_CONFIG = {
  advisory: { label: 'Observe', className: 'bg-surface-tertiary text-content-secondary' },
  warn: { label: 'Warn', className: 'bg-warning/10 text-warning' },
  block: { label: 'Require', className: 'bg-accent/10 text-accent' },
} as const;

interface EnforcementBadgeProps {
  level: string;
  className?: string;
}

export function EnforcementBadge({ level, className }: EnforcementBadgeProps) {
  const config = LEVEL_CONFIG[level as keyof typeof LEVEL_CONFIG] ?? LEVEL_CONFIG.advisory;

  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-2xs font-medium uppercase tracking-wide',
        config.className,
        className,
      )}
      aria-label={`Enforcement level: ${config.label}`}
    >
      {config.label}
    </span>
  );
}
