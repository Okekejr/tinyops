'use client';

import { cn, cva, type VariantProps } from '@/lib/utils';
import { forwardRef, useId, useRef, useCallback, useEffect, type TextareaHTMLAttributes } from 'react';
import { AlertCircle } from 'lucide-react';

const textareaVariants = cva(
  [
    'flex w-full rounded bg-bg-inset border text-text-default text-body resize-none',
    'placeholder:text-text-placeholder',
    'transition-colors duration-150',
    'hover:border-line-default',
    'focus:outline-none focus:border-line-strong focus:shadow-glow-accent',
    'disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:border-line-subtle',
    'aria-[invalid=true]:border-status-danger aria-[invalid=true]:hover:border-status-danger aria-[invalid=true]:focus:shadow-glow-danger',
  ].join(' '),
  {
    variants: {
      variant: {
        default: 'border-line-subtle',
        ghost: 'border-transparent bg-transparent hover:bg-bg-raised hover:border-transparent',
      },
    },
    defaultVariants: { variant: 'default' },
  }
);

interface TextareaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'children'>, VariantProps<typeof textareaVariants> {
  label?: string;
  description?: string;
  error?: string;
  autoResize?: boolean;
  maxRows?: number;
}

const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, variant, label, description, error, autoResize, maxRows, id: idProp, rows = 3, ...props }, ref) => {
    const autoId = useId();
    const id = idProp ?? autoId;
    const internalRef = useRef<HTMLTextAreaElement | null>(null);

    const adjustHeight = useCallback(() => {
      const el = internalRef.current;
      if (!el || !autoResize) return;
      el.style.height = 'auto';
      const lineHeight = parseInt(getComputedStyle(el).lineHeight) || 24;
      const max = maxRows ? lineHeight * maxRows + 16 : Infinity;
      el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    }, [autoResize, maxRows]);

    useEffect(() => { adjustHeight(); }, [adjustHeight, props.value, props.defaultValue]);

    return (
      <div className="flex flex-col gap-1.5">
        {label && <label htmlFor={id} className="text-body-sm font-medium text-text-primary">{label}</label>}
        {description && <p className="text-caption text-text-tertiary">{description}</p>}
        <textarea
          ref={(el) => {
            internalRef.current = el;
            if (typeof ref === 'function') ref(el);
            else if (ref) (ref as React.MutableRefObject<HTMLTextAreaElement | null>).current = el;
          }}
          id={id}
          rows={rows}
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-error` : undefined}
          onInput={adjustHeight}
          className={cn(textareaVariants({ variant }), 'px-3 py-2', className)}
          {...props}
        />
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
Textarea.displayName = 'Textarea';

export { Textarea, textareaVariants };
