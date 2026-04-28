'use client';

import { useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Check, AlertTriangle, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { PolicySuggestion } from '@tinyops/shared';

interface SuggestionChecklistProps {
  suggestions: PolicySuggestion[];
  onApply: (selected: PolicySuggestion[]) => void;
  onSkip: () => void;
  remainingQuota: number;
  appliedIds?: Set<string>;
  failedItems?: Array<{ suggestion: PolicySuggestion; error: string }>;
  retryMode?: boolean;
}

const CATEGORY_LABELS: Record<string, string> = {
  'branch-protection': 'Branch Protection',
  'code-review': 'Code Review',
  'testing': 'Testing',
  'pr-quality': 'PR Quality',
};

const CATEGORY_ORDER = ['branch-protection', 'code-review', 'testing', 'pr-quality'];

export function SuggestionChecklist({
  suggestions,
  onApply,
  onSkip,
  remainingQuota,
  appliedIds = new Set(),
  failedItems = [],
  retryMode = false,
}: SuggestionChecklistProps) {
  const shouldReduceMotion = useReducedMotion();
  const [selected, setSelected] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    suggestions.forEach((s) => {
      if (s.preChecked && !appliedIds.has(s.id)) initial.add(s.id);
    });
    return initial;
  });
  const [expandedRepos, setExpandedRepos] = useState<Set<string>>(new Set());

  const toggle = (id: string) => {
    if (appliedIds.has(id)) return;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAll = () => {
    const all = new Set<string>();
    suggestions.forEach((s) => { if (!appliedIds.has(s.id)) all.add(s.id); });
    setSelected(all);
  };

  const deselectAll = () => setSelected(new Set());

  const selectedCount = selected.size;
  const overQuota = selectedCount > remainingQuota;

  const grouped = CATEGORY_ORDER
    .map((cat) => ({
      category: cat,
      label: CATEGORY_LABELS[cat] ?? cat,
      items: suggestions.filter((s) => s.category === cat),
    }))
    .filter((g) => g.items.length > 0);

  const failedMap = new Map(failedItems.map((f) => [f.suggestion.id, f.error]));

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold text-content-primary mb-1">
          {retryMode ? 'Retry remaining policies' : 'Recommended policies'}
        </h2>
        <p className="text-sm text-content-tertiary mb-4">
          Policies are automated checks on your pull requests. They&apos;ll watch for problems and
          notify you — no code changes required.
        </p>
      </div>

      <div className="flex items-center justify-between">
        <button onClick={selectAll} className="text-2xs text-accent hover:text-accent-muted">
          Select all ({suggestions.length - appliedIds.size})
        </button>
        <button onClick={deselectAll} className="text-2xs text-content-tertiary hover:text-content-secondary">
          Deselect all
        </button>
      </div>

      {grouped.map((group) => (
        <div key={group.category}>
          <h4 className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-2 mt-4">
            {group.label}
          </h4>
          <div className="space-y-2">
            {group.items.map((suggestion) => {
              const isApplied = appliedIds.has(suggestion.id);
              const isSelected = selected.has(suggestion.id);
              const failError = failedMap.get(suggestion.id);
              const isExpanded = expandedRepos.has(suggestion.id);

              return (
                <motion.div
                  key={suggestion.id}
                  initial={shouldReduceMotion ? undefined : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  className={cn(
                    'rounded-xl border p-4 transition-all',
                    isApplied
                      ? 'border-success/30 bg-success/5'
                      : isSelected
                        ? 'border-accent/30 bg-accent/5'
                        : 'border-edge',
                    failError && 'border-danger/30',
                  )}
                >
                  <div className="flex items-start gap-3">
                    <button
                      role="checkbox"
                      aria-checked={isApplied || isSelected}
                      disabled={isApplied}
                      onClick={() => toggle(suggestion.id)}
                      className={cn(
                        'mt-0.5 flex h-5 w-5 min-w-[2.75rem] min-h-[2.75rem] items-center justify-center rounded-md border transition-colors',
                        isApplied
                          ? 'border-success/40 bg-success/20'
                          : isSelected
                            ? 'border-accent/40 bg-accent/10'
                            : 'border-edge hover:border-edge-secondary',
                      )}
                    >
                      {(isApplied || isSelected) && (
                        <Check className={cn('h-3 w-3', isApplied ? 'text-success' : 'text-accent')} />
                      )}
                    </button>
                    <div className="flex-1 space-y-1.5 min-w-0">
                      <p className="text-sm font-medium text-content-primary">{suggestion.name}</p>
                      <p className="text-xs text-content-tertiary">{suggestion.reason}</p>
                      <div className="text-2xs text-content-tertiary">
                        Applies to:{' '}
                        {suggestion.repos.length <= 3 ? (
                          suggestion.repos.join(', ')
                        ) : (
                          <>
                            {suggestion.repos.slice(0, 2).join(', ')}{' '}
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedRepos((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(suggestion.id)) next.delete(suggestion.id);
                                  else next.add(suggestion.id);
                                  return next;
                                });
                              }}
                              className="text-accent hover:text-accent-muted inline-flex items-center gap-0.5"
                            >
                              +{suggestion.repos.length - 2} more
                              <ChevronDown className={cn('h-3 w-3 transition-transform', isExpanded && 'rotate-180')} />
                            </button>
                            {isExpanded && (
                              <span className="block mt-1">
                                {suggestion.repos.slice(2).join(', ')}
                              </span>
                            )}
                          </>
                        )}
                      </div>
                      {failError && (
                        <p className="text-2xs text-danger flex items-center gap-1">
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          {failError}
                        </p>
                      )}
                      {isApplied && (
                        <p className="text-2xs text-success flex items-center gap-1">
                          <Check className="h-3 w-3 shrink-0" />
                          Created
                        </p>
                      )}
                    </div>
                    <span className="text-2xs font-medium text-accent/80 bg-accent/10 px-2 py-0.5 rounded-full shrink-0">
                      Watch-only
                    </span>
                  </div>
                </motion.div>
              );
            })}
          </div>
        </div>
      ))}

      {overQuota && (
        <div className="rounded-lg border border-warning/30 bg-warning/5 px-4 py-3 text-xs text-warning">
          Your plan allows {remainingQuota} more {remainingQuota === 1 ? 'policy' : 'policies'}.
          Deselect some to continue, or upgrade for unlimited policies.
        </div>
      )}

      <p className="text-2xs text-content-tertiary text-center max-w-sm mx-auto mt-2">
        Watch-only mode observes without blocking. You&apos;ll see reports before enforcing anything.
      </p>

      <div className="flex items-center justify-between pt-2">
        <button onClick={onSkip} className="text-xs text-content-tertiary hover:text-content-secondary">
          Skip — I&apos;ll set up later
        </button>
        <Button
          size="sm"
          disabled={selectedCount === 0 || overQuota}
          onClick={() => {
            const items = suggestions.filter((s) => selected.has(s.id));
            onApply(items);
          }}
        >
          {retryMode
            ? `Retry remaining (${selectedCount})`
            : `Apply ${selectedCount} ${selectedCount === 1 ? 'policy' : 'policies'} in watch-only mode`}
        </Button>
      </div>
    </div>
  );
}
