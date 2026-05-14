'use client';

import { useState } from 'react';
import { ChevronDown, Check, AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';

interface RuleDiff {
  name: string;
  previousMode: string;
  restoredMode: string | null;
}

interface RuleStateDiffProps {
  rules: RuleDiff[];
}

export function RuleStateDiff({ rules }: RuleStateDiffProps) {
  const [expanded, setExpanded] = useState(false);

  if (!rules.length) return null;

  const failed = rules.filter(r => !r.restoredMode);
  const restored = rules.filter(r => r.restoredMode);
  const visibleCount = 5;
  const hasMore = restored.length > visibleCount;
  const displayedRestored = expanded ? restored : restored.slice(0, visibleCount);

  return (
    <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-4 space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium text-content-primary">
          {restored.length} rule{restored.length !== 1 ? 's' : ''} restored
        </p>
        {rules.length > visibleCount && (
          <button
            onClick={() => setExpanded(!expanded)}
            className="text-white/40 hover:text-white/60 transition-colors"
            aria-label={expanded ? 'Show less' : 'Show all'}
          >
            <ChevronDown className={cn('w-4 h-4 transition-transform', expanded && 'rotate-180')} />
          </button>
        )}
      </div>

      {failed.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs text-amber-400 flex items-center gap-1.5">
            <AlertTriangle className="w-3 h-3" />
            Couldn&apos;t auto-restore ({failed.length} rule{failed.length !== 1 ? 's' : ''})
          </p>
          {failed.map(rule => (
            <div key={rule.name} className="flex items-center gap-2 pl-5">
              <span className="text-xs text-content-secondary">{rule.name}</span>
              <span className="text-[10px] text-content-tertiary line-through">{rule.previousMode}</span>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-1">
        {displayedRestored.map(rule => (
          <div key={rule.name} className="flex items-center gap-2">
            <Check className="w-3 h-3 text-emerald-400 shrink-0" />
            <span className="text-xs text-content-secondary truncate">{rule.name}</span>
            <span className="text-[10px] text-content-tertiary line-through">{rule.previousMode}</span>
            <span className="text-[10px] text-content-tertiary">→</span>
            <span className="text-[10px] text-emerald-400">{rule.restoredMode}</span>
          </div>
        ))}
      </div>

      {hasMore && !expanded && (
        <button
          onClick={() => setExpanded(true)}
          className="text-xs text-accent hover:text-accent/80 transition-colors"
        >
          and {restored.length - visibleCount} more rule{restored.length - visibleCount !== 1 ? 's' : ''}
        </button>
      )}
    </div>
  );
}
