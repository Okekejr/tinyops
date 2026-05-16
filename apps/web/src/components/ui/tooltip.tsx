'use client';

import { useId } from 'react';
import { cn } from '@/lib/utils';

type TooltipSide = 'top' | 'bottom' | 'left' | 'right';

const sideStyles: Record<TooltipSide, string> = {
  top: 'bottom-full mb-2 left-1/2 -translate-x-1/2',
  bottom: 'top-full mt-2 left-1/2 -translate-x-1/2',
  left: 'right-full mr-2 top-1/2 -translate-y-1/2',
  right: 'left-full ml-2 top-1/2 -translate-y-1/2',
};

interface TooltipProps {
  content: string;
  children: React.ReactNode;
  side?: TooltipSide;
  delayDuration?: number;
  className?: string;
}

export function Tooltip({ content, children, side = 'bottom', className }: TooltipProps) {
  const id = useId();

  return (
    <span className={cn('relative group/tooltip inline-flex', className)} tabIndex={0}>
      <span aria-describedby={id}>{children}</span>
      <span
        id={id}
        role="tooltip"
        className={cn(
          'pointer-events-none absolute rounded-lg bg-surface-elevated border border-edge px-2.5 py-1.5 text-2xs text-content-secondary',
          'opacity-0 group-hover/tooltip:opacity-100 group-focus-within/tooltip:opacity-100 transition-opacity duration-150',
          'min-w-[180px] max-w-[320px] whitespace-normal shadow-lg break-words',
          `z-[var(--z-tooltip)]`,
          sideStyles[side],
        )}
      >
        {content}
      </span>
    </span>
  );
}
