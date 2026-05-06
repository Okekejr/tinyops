'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { useCallback } from 'react';
import { cn } from '@/lib/utils';
import { TERMINOLOGY } from '@tinyops/shared';
import { TransitionHint } from '@/components/ui/transition-hint';

type RuleMode = 'disabled' | 'shadow' | 'live';

interface RuleStateControlProps {
  mode: RuleMode;
  onChange: (mode: RuleMode) => void;
  disabled?: boolean;
  canSetLive?: boolean;
}

const modes: { value: RuleMode; label: string }[] = [
  { value: 'disabled', label: TERMINOLOGY.ruleModes.disabled.label },
  { value: 'shadow', label: TERMINOLOGY.ruleModes.shadow.label },
  { value: 'live', label: TERMINOLOGY.ruleModes.live.label },
];

const pillColors: Record<RuleMode, string> = {
  disabled: 'bg-surface-tertiary',
  shadow: 'bg-purple-500/15',
  live: 'bg-success/15',
};

const textColors: Record<RuleMode, string> = {
  disabled: 'text-content-primary',
  shadow: 'text-purple-300',
  live: 'text-success',
};

export function RuleStateControl({ mode, onChange, disabled, canSetLive = true }: RuleStateControlProps) {
  const reducedMotion = useReducedMotion();
  const currentIndex = modes.findIndex((m) => m.value === mode);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (disabled) return;
      let nextIndex = currentIndex;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        nextIndex = Math.min(currentIndex + 1, modes.length - 1);
        e.preventDefault();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        nextIndex = Math.max(currentIndex - 1, 0);
        e.preventDefault();
      }
      if (nextIndex !== currentIndex) {
        const targetMode = modes[nextIndex].value;
        if (targetMode === 'live' && !canSetLive) return;
        onChange(targetMode);
      }
    },
    [currentIndex, disabled, onChange, canSetLive],
  );

  return (
    <div className="space-y-1">
      <div
        className={cn(
          'relative flex rounded-lg border border-edge',
          disabled && 'opacity-40 pointer-events-none',
        )}
        role="radiogroup"
        aria-label="Rule mode"
        onKeyDown={handleKeyDown}
      >
        <motion.div
          className={cn('absolute inset-y-0.5 rounded-md', pillColors[mode])}
          style={{ width: `${100 / modes.length}%` }}
          animate={{ x: `${currentIndex * 100}%` }}
          transition={
            reducedMotion
              ? { duration: 0 }
              : { type: 'spring', stiffness: 400, damping: 28 }
          }
        />

        {modes.map((m) => {
          const isLiveRestricted = m.value === 'live' && !canSetLive;
          return (
            <button
              key={m.value}
              role="radio"
              aria-checked={mode === m.value}
              aria-disabled={isLiveRestricted || undefined}
              tabIndex={mode === m.value ? 0 : -1}
              disabled={disabled || isLiveRestricted}
              onClick={() => !isLiveRestricted && onChange(m.value)}
              className={cn(
                'relative z-10 flex-1 px-3 py-1.5 text-xs font-medium transition-colors',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-inset',
                isLiveRestricted && 'opacity-50 cursor-not-allowed',
                mode === m.value ? textColors[m.value] : 'text-content-tertiary hover:text-content-secondary',
              )}
            >
              {isLiveRestricted ? 'Live (Admin)' : m.label}
            </button>
          );
        })}
      </div>
      <TransitionHint storageKey="tinyops_term_watch_seen" previousTerm="Shadow" />
    </div>
  );
}
