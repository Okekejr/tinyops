import { cn, cva, type VariantProps } from '@/lib/utils';

const progressVariants = cva('h-full rounded-full transition-all duration-500 ease-[var(--ease-out)]', {
  variants: {
    variant: {
      default: 'bg-accent',
      success: 'bg-status-success',
      warning: 'bg-status-warning',
      danger: 'bg-status-danger',
    },
  },
  defaultVariants: { variant: 'default' },
});

interface ProgressProps extends VariantProps<typeof progressVariants> {
  value: number;
  max?: number;
  size?: 'sm' | 'md';
  label?: string;
  'aria-label'?: string;
  showValue?: boolean;
  indeterminate?: boolean;
  animated?: boolean;
  className?: string;
}

export function Progress({ value, max = 100, variant, size = 'sm', label, 'aria-label': ariaLabel, showValue, indeterminate, animated = true, className }: ProgressProps) {
  const percentage = Math.min(100, Math.max(0, (value / max) * 100));

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {(label || showValue) && (
        <div className="flex items-center justify-between text-caption text-text-secondary">
          {label && <span>{label}</span>}
          {showValue && <span>{Math.round(percentage)}%</span>}
        </div>
      )}
      <div
        className={cn('rounded-full bg-bg-raised overflow-hidden', size === 'sm' ? 'h-1' : 'h-2')}
        role="progressbar"
        {...(indeterminate
          ? { 'aria-valuetext': 'Loading' }
          : { 'aria-valuenow': value, 'aria-valuemin': 0, 'aria-valuemax': max }
        )}
        aria-label={ariaLabel ?? label ?? 'Progress'}
      >
        {indeterminate ? (
          <div className="h-full w-1/3 rounded-full bg-accent animate-[shimmer_1.5s_linear_infinite]" />
        ) : (
          <div
            className={cn(progressVariants({ variant }), !animated && 'transition-none')}
            style={{ width: `${percentage}%` }}
          />
        )}
      </div>
    </div>
  );
}
