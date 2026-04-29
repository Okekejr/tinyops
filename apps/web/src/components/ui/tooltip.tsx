'use client';

import { useId } from 'react';
import { cn } from '@/lib/utils';

interface TooltipProps {
  content: string;
  children: React.ReactNode;
  className?: string;
}

export function Tooltip({ content, children, className }: TooltipProps) {
  const id = useId();

  return (
    <span className={cn('relative group/tooltip inline-flex', className)} tabIndex={0}>
      <span aria-describedby={id}>{children}</span>
      <span
        id={id}
        role="tooltip"
        className="pointer-events-none absolute left-1/2 -translate-x-1/2 top-full mt-2
          rounded-lg bg-surface-elevated border border-edge px-2.5 py-1.5 text-2xs text-content-secondary
          opacity-0 group-hover/tooltip:opacity-100 group-focus-within/tooltip:opacity-100 transition-opacity duration-150
          max-w-[220px] whitespace-normal z-50 shadow-lg"
      >
        {content}
      </span>
    </span>
  );
}
