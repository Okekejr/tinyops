'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import { ShieldCheck, UserCheck, ShieldAlert, AlertTriangle, Info } from 'lucide-react';
import { cn } from '@/lib/utils';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Tooltip } from '@/components/ui/tooltip';
import type { ErrorBehavior } from '@tinyops/shared';

const OPTIONS: ReadonlyArray<{
  value: ErrorBehavior;
  label: string;
  description: string;
  icon: typeof ShieldCheck;
  tint?: 'warning' | 'danger';
  warning?: string;
}> = [
  {
    value: 'auto_pass',
    label: 'Keep PRs moving',
    description: 'Auto-pass. PRs continue while the issue is resolved. You\'ll be notified of the error.',
    icon: ShieldCheck,
  },
  {
    value: 'require_manual',
    label: 'Wait for team review',
    description: 'Post a "pending" status. A team member must manually approve the PR to unblock it.',
    icon: UserCheck,
    tint: 'warning',
  },
  {
    value: 'block',
    label: 'Stop all merges',
    description: 'Post a "failure" status. The PR cannot merge until the policy evaluates successfully.',
    icon: ShieldAlert,
    tint: 'danger',
    warning: 'During outages, ALL PRs to affected repos will be blocked until the issue is resolved. The circuit breaker auto-downgrades to "Wait for team review" after sustained failures (~30 min).',
  },
];

interface ErrorBehaviorPickerProps {
  value: ErrorBehavior;
  onChange: (value: ErrorBehavior) => void;
  enforcementLevel?: string;
  isInitialCreation?: boolean;
  policySlug?: string;
}

export function ErrorBehaviorPicker({ value, onChange, enforcementLevel, isInitialCreation, policySlug }: ErrorBehaviorPickerProps) {
  const [confirmingBlock, setConfirmingBlock] = useState(false);
  const prefersReducedMotion = useReducedMotion();
  const groupRef = useRef<HTMLDivElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (confirmingBlock) cancelButtonRef.current?.focus();
  }, [confirmingBlock]);

  const blockDisabled = enforcementLevel !== 'block';

  const handleSelect = (newValue: ErrorBehavior) => {
    if (newValue === 'block' && value !== 'block') {
      setConfirmingBlock(true);
      return;
    }
    setConfirmingBlock(false);
    onChange(newValue);
  };

  const confirmBlock = () => {
    setConfirmingBlock(false);
    onChange('block');
  };

  const cancelBlock = () => {
    setConfirmingBlock(false);
  };

  const navigableOptions = OPTIONS.filter(o => o.value !== 'block' || !blockDisabled);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    const options = navigableOptions.map(o => o.value);
    const currentIndex = options.indexOf(value);
    let nextIndex = currentIndex;

    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault();
      nextIndex = (currentIndex + 1) % options.length;
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault();
      nextIndex = (currentIndex - 1 + options.length) % options.length;
    }

    if (nextIndex !== currentIndex) {
      setConfirmingBlock(false);
      onChange(options[nextIndex]);
      const buttons = groupRef.current?.querySelectorAll('[role="radio"]:not([aria-disabled="true"])');
      (buttons?.[nextIndex] as HTMLElement)?.focus();
    }
  }, [value, navigableOptions, onChange]);

  return (
    <div className="mt-6">
      <div className="flex items-center gap-2 mb-1.5">
        <p className="text-xs font-medium text-content-secondary">
          If TinyOps can&apos;t run this check
        </p>
        <Tooltip content="Causes: GitHub API outage, expired token, network timeout, or TinyOps disruption" side="top">
          <Info className="h-3.5 w-3.5 text-content-tertiary" aria-hidden="true" />
        </Tooltip>
      </div>
      <p className="text-2xs text-content-tertiary mb-3">
        Controls what happens when TinyOps itself has a problem evaluating this policy. This is rare — most policies evaluate successfully 99%+ of the time.
      </p>

      {isInitialCreation && enforcementLevel === 'block' && value === 'auto_pass' && (
        <motion.div
          initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
          animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.4 }}
          className="mb-3 rounded-lg border border-accent/20 bg-accent/5 px-3 py-2 text-2xs text-content-secondary"
        >
          Since this policy blocks merges, consider &quot;Wait for team review&quot; so errors don&apos;t silently pass.
        </motion.div>
      )}

      <div
        ref={groupRef}
        className="flex flex-col gap-2"
        role="radiogroup"
        aria-label="Error behavior when policy evaluation fails"
        onKeyDown={handleKeyDown}
      >
        {OPTIONS.map((option) => {
          const active = value === option.value;
          const disabled = option.value === 'block' && blockDisabled;
          const Icon = option.icon;

          return (
            <button
              key={option.value}
              role="radio"
              type="button"
              aria-checked={active}
              aria-disabled={disabled || undefined}
              aria-describedby={option.warning ? `warning-${option.value}` : disabled ? `disabled-${option.value}` : undefined}
              tabIndex={active ? 0 : -1}
              onClick={() => !disabled && handleSelect(option.value)}
              className={cn(
                'relative flex items-start gap-3 rounded-xl border p-3.5 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-offset-1',
                disabled && 'opacity-50 cursor-not-allowed',
                active
                  ? 'border-accent bg-accent/5'
                  : 'border-edge hover:border-edge-secondary hover:bg-surface-secondary/30',
                confirmingBlock && option.value === 'block' && 'border-warning bg-warning/5',
              )}
            >
              <div className={cn(
                'flex items-center justify-center h-6 w-6 rounded-lg shrink-0',
                active ? 'bg-accent/10' : option.tint === 'warning' ? 'bg-warning/5' : option.tint === 'danger' ? 'bg-danger/5' : 'bg-surface-secondary',
              )}>
                <Icon className={cn('h-3.5 w-3.5', active ? 'text-accent' : option.tint === 'warning' ? 'text-warning/70' : option.tint === 'danger' ? 'text-danger/70' : 'text-content-tertiary')} />
              </div>
              <div className="flex-1 min-w-0">
                <span className={cn('text-sm font-medium block', active ? 'text-content-primary' : 'text-content-secondary')}>
                  {option.label}
                  {option.value === 'auto_pass' && (
                    <span className="ml-1.5 text-2xs font-normal text-content-tertiary">(default)</span>
                  )}
                </span>
                <span className="text-2xs text-content-tertiary leading-relaxed mt-0.5 block">
                  {option.description}
                </span>
                {option.warning && !disabled && (
                  <span id={`warning-${option.value}`} className="flex items-start gap-1.5 mt-2 text-2xs text-warning leading-relaxed">
                    <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />
                    {option.warning}
                  </span>
                )}
                {disabled && (
                  <span id={`disabled-${option.value}`} className="mt-1.5 text-2xs text-content-tertiary block">
                    Only available when enforcement is set to &quot;Require&quot;
                  </span>
                )}
              </div>
              {active && (
                <div className="absolute top-3.5 right-3.5 h-4 w-4 rounded-full bg-accent flex items-center justify-center">
                  <svg className="h-2.5 w-2.5 text-surface-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                  </svg>
                </div>
              )}
            </button>
          );
        })}
      </div>

      <AnimatePresence>
        {confirmingBlock && (
          <motion.div
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
            animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, height: 'auto' }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
            transition={{ type: 'spring', stiffness: 300, damping: 24 }}
            className="overflow-hidden"
          >
            <div
              role="alertdialog"
              aria-labelledby="block-confirm-title"
              aria-describedby="block-confirm-desc"
              className="mt-3 rounded-lg border border-warning/20 bg-warning/5 p-3"
            >
              <p id="block-confirm-title" className="sr-only">Confirm strict error behavior</p>
              <p id="block-confirm-desc" className="text-2xs text-content-secondary mb-2.5">
                This will block <strong>all PRs</strong> to affected repos during outages. The circuit breaker will auto-downgrade to &quot;Wait for team review&quot; after sustained failures (~30 min).
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={confirmBlock}
                  className="rounded-md bg-warning/10 border border-warning/30 px-3 py-1.5 text-2xs font-medium text-warning hover:bg-warning/20 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warning/50 focus-visible:ring-offset-1"
                >
                  Confirm: stop all merges on error
                </button>
                <button
                  ref={cancelButtonRef}
                  type="button"
                  onClick={cancelBlock}
                  className="rounded-md px-3 py-1.5 text-2xs font-medium text-content-tertiary hover:text-content-secondary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-offset-1"
                >
                  Cancel
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {value !== 'auto_pass' && (
        <div className="mt-3 rounded-lg border border-edge bg-surface-secondary/30 p-3">
          <p className="text-2xs font-medium text-content-secondary mb-1">What this means on GitHub:</p>
          <div className="flex items-center gap-2 text-2xs text-content-tertiary">
            <span className={cn(
              'inline-block h-2 w-2 rounded-full',
              value === 'block' ? 'bg-danger' : 'bg-warning',
            )} />
            <span className="font-mono">
              TinyOps/{policySlug || 'your-policy'} — {value === 'block'
                ? 'Check failed — PR blocked. Ask an admin to clear at TinyOps.'
                : 'Check failed — awaiting team approval. Approve at TinyOps.'}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
