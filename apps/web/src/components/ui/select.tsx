'use client';

import { cn } from '@/lib/utils';
import { useState, useRef, useEffect, useCallback, useId, type KeyboardEvent } from 'react';
import { ChevronDown, Search, AlertCircle } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { presets } from '@/components/ui/motion';
import { Spinner } from '@/components/ui/spinner';

export interface SelectOption {
  value: string;
  label: string;
  group?: string;
  disabled?: boolean;
}

interface SelectProps {
  options: SelectOption[];
  value?: string;
  onChange?: (value: string) => void;
  name?: string;
  placeholder?: string;
  label?: string;
  description?: string;
  error?: string;
  size?: 'sm' | 'md' | 'lg';
  searchable?: boolean;
  loading?: boolean;
  disabled?: boolean;
  emptyMessage?: string;
  maxHeight?: number;
  className?: string;
  id?: string;
}

const sizeStyles = {
  sm: 'h-8 px-3 text-body-sm',
  md: 'h-9 px-3 text-body',
  lg: 'h-11 px-4 text-body',
};

export function Select({
  options,
  value,
  onChange,
  name,
  placeholder = 'Select...',
  label,
  description,
  error,
  size = 'md',
  searchable = false,
  loading = false,
  disabled = false,
  emptyMessage = 'No options',
  maxHeight = 256,
  className,
  id: idProp,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [activeIndex, setActiveIndex] = useState(-1);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const autoId = useId();
  const id = idProp ?? autoId;
  const listboxId = `${id}-listbox`;
  const shouldReduceMotion = useReducedMotion();

  const selectedOption = options.find((o) => o.value === value);

  const filtered = searchable && search
    ? options.filter((o) => o.label.toLowerCase().includes(search.toLowerCase()))
    : options;

  const enabledFiltered = filtered.filter((o) => !o.disabled);

  const close = useCallback(() => {
    setOpen(false);
    setSearch('');
    setActiveIndex(-1);
    triggerRef.current?.focus();
  }, []);

  const selectOption = useCallback((opt: SelectOption) => {
    if (opt.disabled) return;
    onChange?.(opt.value);
    close();
  }, [onChange, close]);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (
        triggerRef.current?.contains(e.target as Node) ||
        listRef.current?.contains(e.target as Node)
      ) return;
      close();
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open, close]);

  useEffect(() => {
    if (open && searchable) {
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  }, [open, searchable]);

  const handleKeyDown = (e: KeyboardEvent) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setOpen(true);
        return;
      }
      return;
    }

    switch (e.key) {
      case 'ArrowDown': {
        e.preventDefault();
        const next = activeIndex < enabledFiltered.length - 1 ? activeIndex + 1 : 0;
        setActiveIndex(next);
        break;
      }
      case 'ArrowUp': {
        e.preventDefault();
        const prev = activeIndex > 0 ? activeIndex - 1 : enabledFiltered.length - 1;
        setActiveIndex(prev);
        break;
      }
      case 'Home': {
        e.preventDefault();
        setActiveIndex(0);
        break;
      }
      case 'End': {
        e.preventDefault();
        setActiveIndex(enabledFiltered.length - 1);
        break;
      }
      case 'Enter':
      case ' ': {
        e.preventDefault();
        if (activeIndex >= 0 && enabledFiltered[activeIndex]) {
          selectOption(enabledFiltered[activeIndex]);
        }
        break;
      }
      case 'Escape': {
        e.preventDefault();
        close();
        break;
      }
    }
  };

  const activeOptionId = activeIndex >= 0 && enabledFiltered[activeIndex]
    ? `${id}-option-${enabledFiltered[activeIndex].value}`
    : undefined;

  const hasError = !!error;

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {label && <label htmlFor={id} className="text-body-sm font-medium text-text-primary">{label}</label>}
      {description && <p className="text-caption text-text-tertiary">{description}</p>}
      <div className="relative">
        <button
          ref={triggerRef}
          id={id}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-controls={open ? listboxId : undefined}
          aria-activedescendant={open ? activeOptionId : undefined}
          aria-invalid={hasError}
          disabled={disabled}
          onClick={() => setOpen(!open)}
          onKeyDown={handleKeyDown}
          className={cn(
            'flex w-full items-center justify-between rounded bg-bg-inset border text-left transition-colors duration-150',
            'hover:border-line-default',
            'focus:outline-none focus:border-line-strong focus:shadow-glow-accent',
            'disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:border-line-subtle',
            hasError ? 'border-status-danger hover:border-status-danger focus:shadow-glow-danger' : 'border-line-subtle',
            sizeStyles[size],
          )}
        >
          <span className={cn(selectedOption ? 'text-text-default' : 'text-text-placeholder')}>
            {selectedOption?.label ?? placeholder}
          </span>
          <ChevronDown className={cn('h-4 w-4 text-text-placeholder transition-transform', open && 'rotate-180')} />
        </button>

        {name && <input type="hidden" name={name} value={value ?? ''} />}

        <AnimatePresence>
          {open && (
            <motion.div
              ref={listRef}
              {...(shouldReduceMotion ? {} : presets.scaleIn)}
              className={cn(
                'absolute left-0 right-0 top-full mt-1 rounded-md bg-bg-elevated border border-line-default shadow-md overflow-hidden',
                `z-[var(--z-dropdown)]`,
              )}
            >
              {searchable && (
                <div className="flex items-center gap-2 px-3 py-2 border-b border-line-subtle">
                  <Search className="h-4 w-4 text-text-placeholder shrink-0" />
                  <input
                    ref={searchRef}
                    type="text"
                    value={search}
                    onChange={(e) => { setSearch(e.target.value); setActiveIndex(0); }}
                    onKeyDown={handleKeyDown}
                    placeholder="Search..."
                    className="flex-1 bg-transparent text-body-sm text-text-default placeholder:text-text-placeholder outline-none"
                  />
                </div>
              )}
              <div
                id={listboxId}
                role="listbox"
                style={{ maxHeight }}
                className="overflow-y-auto py-1"
              >
                {loading ? (
                  <div className="flex items-center justify-center py-6">
                    <Spinner size="sm" />
                  </div>
                ) : filtered.length === 0 ? (
                  <div className="py-4 text-center text-body-sm text-text-tertiary">{emptyMessage}</div>
                ) : (
                  filtered.map((opt) => {
                    const enabledIndex = enabledFiltered.indexOf(opt);
                    const isActive = enabledIndex === activeIndex;
                    const isSelected = opt.value === value;
                    return (
                      <div
                        key={opt.value}
                        id={`${id}-option-${opt.value}`}
                        role="option"
                        aria-selected={isSelected}
                        aria-disabled={opt.disabled}
                        onClick={() => selectOption(opt)}
                        onMouseEnter={() => !opt.disabled && setActiveIndex(enabledIndex)}
                        className={cn(
                          'px-3 py-2 text-body-sm cursor-pointer transition-colors',
                          isActive && 'bg-interactive-hover',
                          isSelected && 'text-accent-text font-medium',
                          !isSelected && 'text-text-default',
                          opt.disabled && 'opacity-40 cursor-not-allowed',
                        )}
                      >
                        {opt.label}
                      </div>
                    );
                  })
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      {error && (
        <p className="flex items-center gap-1 text-caption text-status-danger">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          {error}
        </p>
      )}
    </div>
  );
}
