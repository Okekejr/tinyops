'use client';

import { Eye, MessageSquare, Shield, ArrowRight } from 'lucide-react';
import { cn } from '@/lib/utils';

const LEVELS = [
  {
    value: 'advisory',
    label: 'Observe',
    description: 'Watch only. See what would be flagged without affecting merges. The policy IS active, it just watches instead of blocking.',
    icon: Eye,
    recommended: true,
  },
  {
    value: 'warn',
    label: 'Warn',
    description: 'Comment on PRs and send notifications, but allow merge.',
    icon: MessageSquare,
    recommended: false,
  },
  {
    value: 'block',
    label: 'Require',
    description: 'Protect this repo. PRs must pass all conditions before merge.',
    icon: Shield,
    recommended: false,
  },
] as const;

interface EnforcementPickerProps {
  value: string;
  onChange: (level: string) => void;
}

export function EnforcementPicker({ value, onChange }: EnforcementPickerProps) {
  return (
    <div>
      <p className="text-xs font-medium text-content-secondary mb-3">When a PR fails</p>

      {/* Progression Flow */}
      <div className="flex items-center justify-center gap-1 mb-4">
        {LEVELS.map((level, i) => {
          const isActive = value === level.value;
          return (
            <div key={level.value} className="flex items-center gap-1">
              <div className={cn(
                'flex items-center gap-1.5 rounded-full px-2.5 py-1 text-2xs font-medium transition-colors',
                isActive ? 'bg-accent/10 text-accent' : 'text-content-tertiary',
              )}>
                <level.icon className="h-3 w-3" />
                {level.label}
              </div>
              {i < LEVELS.length - 1 && (
                <ArrowRight className="h-3 w-3 text-content-tertiary/50" />
              )}
            </div>
          );
        })}
      </div>

      {/* Level Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3" role="radiogroup" aria-label="PR failure response">
        {LEVELS.map((level) => {
          const active = value === level.value;
          return (
            <button
              key={level.value}
              role="radio"
              aria-checked={active}
              onClick={() => onChange(level.value)}
              className={cn(
                'relative flex flex-col items-center gap-2 rounded-xl border p-4 text-center transition-all',
                active
                  ? 'border-accent bg-accent/5'
                  : 'border-edge hover:border-edge-secondary hover:bg-surface-secondary/30',
              )}
            >
              {level.recommended && (
                <span className="absolute -top-2 right-2 rounded-full bg-accent px-2 py-0.5 text-2xs font-medium text-surface-primary">
                  Recommended
                </span>
              )}
              <level.icon className={cn('h-5 w-5', active ? 'text-accent' : 'text-content-tertiary')} />
              <span className={cn('text-sm font-medium', active ? 'text-content-primary' : 'text-content-secondary')}>
                {level.label}
              </span>
              <span className="text-2xs text-content-tertiary leading-relaxed">{level.description}</span>
            </button>
          );
        })}
      </div>

      <p className="text-2xs text-content-tertiary mt-3 text-center">
        You can change the enforcement level anytime after creation.
      </p>
    </div>
  );
}
