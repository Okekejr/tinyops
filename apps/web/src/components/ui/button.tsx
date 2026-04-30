'use client';

import { cn, cva, type VariantProps } from '@/lib/utils';
import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { Loader2 } from 'lucide-react';

const buttonVariants = cva(
  [
    'inline-flex items-center justify-center gap-2 font-medium transition-all duration-150 rounded-md',
    'focus-visible:outline-none focus-visible:shadow-ring-offset',
    'disabled:opacity-40 disabled:pointer-events-none',
    'active:scale-[0.97] active:transition-none',
  ].join(' '),
  {
    variants: {
      variant: {
        primary: 'bg-accent text-bg-base hover:bg-accent-hover shadow-sm',
        secondary: 'bg-bg-raised text-text-default border border-line-subtle hover:border-line-default hover:bg-bg-elevated',
        ghost: 'text-text-secondary hover:text-text-primary hover:bg-interactive-hover',
        danger: 'bg-status-danger-subtle text-status-danger border border-status-danger/20 hover:bg-status-danger-muted',
        'danger-solid': 'bg-status-danger text-white hover:bg-status-danger-hover',
        inverse: 'bg-white text-bg-base hover:bg-gray-200 shadow-sm font-semibold',
        link: 'text-accent-text hover:text-accent-hover underline-offset-4 hover:underline p-0 h-auto',
      },
      size: {
        xs: 'h-7 px-2 text-caption gap-1',
        sm: 'h-8 px-3 text-body-sm gap-1.5',
        md: 'h-9 px-4 text-body gap-2',
        lg: 'h-11 px-5 text-body gap-2.5',
        icon: 'h-9 w-9',
        'icon-sm': 'h-7 w-7',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  }
);

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, loading, leftIcon, rightIcon, disabled, children, ...props }, ref) => (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : leftIcon}
      {children}
      {!loading && rightIcon}
    </button>
  ),
);
Button.displayName = 'Button';

export { Button, buttonVariants };
