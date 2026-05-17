'use client';

import { cn } from '@/lib/utils';
import { useId, type KeyboardEvent } from 'react';

type ToggleWithLabel = {
  label: string;
  description?: string;
  'aria-label'?: string;
};

type ToggleWithAriaLabel = {
  label?: never;
  description?: never;
  'aria-label': string;
};

type ToggleProps = (ToggleWithLabel | ToggleWithAriaLabel) & {
  checked: boolean;
  onChange: (checked: boolean) => void;
  size?: 'sm' | 'md';
  disabled?: boolean;
  className?: string;
  id?: string;
};

const trackSize = { sm: 'w-8 h-[18px]', md: 'w-10 h-[22px]' };
const thumbSize = { sm: 'h-3.5 w-3.5', md: 'h-4 w-4' };
const thumbTranslate = { sm: { off: 'translateX(2px)', on: 'translateX(14px)' }, md: { off: 'translateX(3px)', on: 'translateX(19px)' } };

export function Toggle({
  checked,
  onChange,
  size = 'md',
  disabled = false,
  label,
  description,
  className,
  id: idProp,
  ...rest
}: ToggleProps) {
  const autoId = useId();
  const id = idProp ?? autoId;

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (!disabled) onChange(!checked);
    }
  };

  const toggle = (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-disabled={disabled}
      aria-label={rest['aria-label']}
      tabIndex={disabled ? -1 : 0}
      onClick={() => !disabled && onChange(!checked)}
      onKeyDown={handleKeyDown}
      className={cn(
        'relative inline-flex shrink-0 rounded-full transition-colors duration-150',
        'focus-visible:outline-none focus-visible:shadow-ring-offset',
        checked ? 'bg-accent' : 'bg-surface-tertiary border border-edge',
        disabled && 'opacity-50 cursor-not-allowed',
        trackSize[size],
      )}
    >
      <span
        className={cn(
          'pointer-events-none absolute top-1/2 -translate-y-1/2 rounded-full bg-white shadow-sm transition-transform duration-150 ease-[var(--ease-out)]',
          thumbSize[size],
        )}
        style={{ transform: `translateY(-50%) ${checked ? thumbTranslate[size].on : thumbTranslate[size].off}` }}
      />
    </button>
  );

  if (!label) return <div className={className}>{toggle}</div>;

  return (
    <div className={cn('flex items-start gap-3', className)}>
      {toggle}
      <div className="flex flex-col">
        <label htmlFor={id} className="text-body-sm font-medium text-text-primary cursor-pointer">{label}</label>
        {description && <p className="text-caption text-text-tertiary">{description}</p>}
      </div>
    </div>
  );
}
