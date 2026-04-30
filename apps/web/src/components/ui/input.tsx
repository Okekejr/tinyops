'use client';

import { cn, cva, type VariantProps } from '@/lib/utils';
import { forwardRef, useId, type InputHTMLAttributes } from 'react';
import { AlertCircle } from 'lucide-react';

const inputVariants = cva(
  [
    'flex w-full rounded bg-bg-inset border text-text-default text-body',
    'placeholder:text-text-placeholder',
    'transition-colors duration-150',
    'hover:border-line-default',
    'focus:outline-none focus:border-line-strong focus:shadow-glow-accent',
    'disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:border-line-subtle',
    'aria-[invalid=true]:border-status-danger aria-[invalid=true]:hover:border-status-danger aria-[invalid=true]:focus:shadow-glow-danger',
  ].join(' '),
  {
    variants: {
      size: {
        sm: 'h-8 px-3 text-body-sm',
        md: 'h-9 px-3',
        lg: 'h-11 px-4',
      },
      variant: {
        default: 'border-line-subtle',
        ghost: 'border-transparent bg-transparent hover:bg-bg-raised hover:border-transparent',
      },
    },
    defaultVariants: { size: 'md', variant: 'default' },
  }
);

interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'>, VariantProps<typeof inputVariants> {
  label?: string;
  description?: string;
  error?: string;
  leftIcon?: React.ReactNode;
  rightElement?: React.ReactNode;
}

const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ className, size, variant, label, description, error, leftIcon, rightElement, id: idProp, ...props }, ref) => {
    const autoId = useId();
    const id = idProp ?? autoId;

    return (
      <div className="flex flex-col gap-1.5">
        {label && <label htmlFor={id} className="text-body-sm font-medium text-text-primary">{label}</label>}
        {description && <p className="text-caption text-text-tertiary">{description}</p>}
        <div className="relative">
          {leftIcon && <div className="absolute left-3 top-1/2 -translate-y-1/2 text-text-placeholder">{leftIcon}</div>}
          <input
            ref={ref}
            id={id}
            aria-invalid={!!error}
            aria-describedby={error ? `${id}-error` : undefined}
            className={cn(inputVariants({ size, variant }), leftIcon && 'pl-9', rightElement && 'pr-9', className)}
            {...props}
          />
          {rightElement && <div className="absolute right-3 top-1/2 -translate-y-1/2">{rightElement}</div>}
        </div>
        {error && (
          <p id={`${id}-error`} className="flex items-center gap-1 text-caption text-status-danger">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            {error}
          </p>
        )}
      </div>
    );
  }
);
Input.displayName = 'Input';

export { Input, inputVariants };
