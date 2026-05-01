'use client';

import { forwardRef } from 'react';
import { Button, type buttonVariants } from './button';
import { Tooltip } from './tooltip';
import { cn } from '@/lib/utils';
import type { VariantProps } from '@/lib/utils';

interface IconButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'>,
    VariantProps<typeof buttonVariants> {
  icon: React.ReactNode;
  label: string;
  loading?: boolean;
  tooltipSide?: 'top' | 'bottom' | 'left' | 'right';
}

const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ icon, label, tooltipSide = 'bottom', className, size, ...props }, ref) => (
    <Tooltip content={label} side={tooltipSide}>
      <Button
        ref={ref}
        size={size ?? 'icon'}
        aria-label={label}
        className={cn('min-h-[44px] min-w-[44px]', className)}
        {...props}
      >
        {icon}
      </Button>
    </Tooltip>
  ),
);
IconButton.displayName = 'IconButton';

export { IconButton };
