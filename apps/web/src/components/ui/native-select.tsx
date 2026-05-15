'use client';

import { cn } from '@/lib/utils';
import { ChevronsUpDown } from 'lucide-react';
import { forwardRef, type SelectHTMLAttributes } from 'react';

type Size = 'xs' | 'sm' | 'md';

const sizeStyles: Record<Size, string> = {
  xs: 'h-7 pl-2 pr-7 text-2xs',
  sm: 'h-8 pl-2.5 pr-8 text-xs',
  md: 'h-9 pl-3 pr-9 text-sm',
};

const iconSizes: Record<Size, string> = {
  xs: 'h-3 w-3 right-1.5',
  sm: 'h-3.5 w-3.5 right-2',
  md: 'h-4 w-4 right-2.5',
};

interface NativeSelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  size?: Size;
}

export const NativeSelect = forwardRef<HTMLSelectElement, NativeSelectProps>(
  ({ className, size = 'md', children, ...props }, ref) => {
    return (
      <div className="relative inline-flex">
        <select
          ref={ref}
          className={cn(
            'appearance-none rounded-lg bg-bg-inset border border-line-subtle text-text-default',
            'hover:border-line-default',
            'focus:outline-none focus:border-line-strong focus:shadow-glow-accent',
            'disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:border-line-subtle',
            'transition-colors duration-150 cursor-pointer',
            sizeStyles[size],
            className,
          )}
          {...props}
        >
          {children}
        </select>
        <ChevronsUpDown
          className={cn(
            'absolute top-1/2 -translate-y-1/2 pointer-events-none text-text-placeholder',
            iconSizes[size],
          )}
        />
      </div>
    );
  },
);

NativeSelect.displayName = 'NativeSelect';
