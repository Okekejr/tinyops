'use client';

import { cn, cva, type VariantProps } from '@/lib/utils';
import { X } from 'lucide-react';

const badgeVariants = cva(
  'inline-flex items-center font-medium uppercase tracking-wide',
  {
    variants: {
      variant: {
        default: 'bg-bg-raised text-text-secondary',
        accent: 'bg-accent-subtle text-accent-text',
        success: 'bg-status-success-subtle text-status-success',
        warning: 'bg-status-warning-subtle text-status-warning',
        danger: 'bg-status-danger-subtle text-status-danger',
        info: 'bg-status-info-subtle text-status-info',
        outline: 'border border-line-default text-text-secondary bg-transparent',
        shadow: 'bg-purple-500/10 text-purple-300',
      },
      size: {
        sm: 'text-caption px-1.5 py-px rounded-full gap-1',
        md: 'text-caption px-2 py-0.5 rounded-full gap-1.5',
        lg: 'text-body-sm px-2.5 py-1 rounded-full gap-1.5',
      },
    },
    defaultVariants: { variant: 'default', size: 'md' },
  }
);

interface BadgeProps extends VariantProps<typeof badgeVariants> {
  children: React.ReactNode;
  className?: string;
  dot?: boolean;
  icon?: React.ReactNode;
  removable?: boolean;
  onRemove?: () => void;
}

export function Badge({ children, variant, size, className, dot, icon, removable, onRemove }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant, size }), className)}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {icon}
      {children}
      {removable && (
        <button type="button" onClick={onRemove} aria-label={`Remove ${typeof children === 'string' ? children : 'item'}`} className="ml-0.5 hover:opacity-70 transition-opacity">
          <X className="h-3 w-3" />
        </button>
      )}
    </span>
  );
}

export { badgeVariants };
