'use client';

import { useState, useEffect } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Check, AlertTriangle, ChevronDown, Eye } from 'lucide-react';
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
  isFirstVisit?: boolean;
}

const CATEGORY_LABELS: Record<string, string> = {
  'branch-protection': 'Branch Protection',
  'code-review': 'Code Review',
  'testing': 'Testing',
  'pr-quality': 'PR Quality',
};

const CATEGORY_DOTS: Record<string, string> = {
  'branch-protection': 'bg-accent',
  'code-review': 'bg-blue-400',
  'testing': 'bg-amber-400',
  'pr-quality': 'bg-purple-400',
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
  isFirstVisit = true,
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

  const selectedCount = selected.size;
  const overQuota = selectedCount > remainingQuota;

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && selectedCount > 0 && !overQuota) {
        const items = suggestions.filter(s => selected.has(s.id) && s.templateId !== null);
        onApply(items);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [selected, suggestions, onApply, selectedCount, overQuota]);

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

  const grouped = CATEGORY_ORDER
    .map((cat) => ({
      category: cat,
      label: CATEGORY_LABELS[cat] ?? cat,
      dot: CATEGORY_DOTS[cat] ?? 'bg-content-tertiary',
      items: suggestions.filter((s) => s.category === cat),
    }))
    .filter((g) => g.items.length > 0);

  const failedMap = new Map(failedItems.map((f) => [f.suggestion.id, f.error]));

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold text-content-primary mb-1 tracking-tight">
          {retryMode ? 'Retry remaining policies' : 'Recommended policies'}
        </h2>
        <p className="text-sm text-content-tertiary mb-4">
          Policies are automated checks on your pull requests. They&apos;ll watch for problems and
          notify you. No code changes required.
        </p>
      </div>

      {remainingQuota !== Infinity && (
        <div className="rounded-xl border border-edge/30 px-4 py-3 text-xs text-content-secondary">
          {isFirstVisit
            ? `Your plan covers ${remainingQuota} ${remainingQuota === 1 ? 'policy' : 'policies'}. Pick your priorities below.`
            : <>Your plan includes {remainingQuota} more {remainingQuota === 1 ? 'policy' : 'policies'}. Pick your priorities below.{' '}
                <a href="/settings/billing" className="text-accent hover:text-accent-muted">Upgrade for unlimited</a>
              </>
          }
        </div>
      )}

      <div className="flex items-center justify-between">
        <button onClick={selectAll} aria-label={`Select all ${suggestions.length - appliedIds.size} policies`} className="text-2xs text-accent hover:text-accent-muted font-medium">
          Select all ({suggestions.length - appliedIds.size})
        </button>
        <button onClick={deselectAll} aria-label="Deselect all policies" className="text-2xs text-content-tertiary hover:text-content-secondary">
          Deselect all
        </button>
      </div>

      {grouped.map((group, gi) => (
        <div key={group.category}>
          <div className="flex items-center gap-2 mb-3 mt-5">
            <div className={cn('h-1.5 w-1.5 rounded-full', group.dot)} />
            <h4 className="text-xs font-medium text-content-tertiary uppercase tracking-wider">
              {group.label}
            </h4>
          </div>
          <div className="space-y-2">
            {group.items.map((suggestion, si) => {
              const isApplied = appliedIds.has(suggestion.id);
              const isSelected = selected.has(suggestion.id);
              const failError = failedMap.get(suggestion.id);
              const isExpanded = expandedRepos.has(suggestion.id);

              return (
                <motion.div
                  key={suggestion.id}
                  initial={shouldReduceMotion ? undefined : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: shouldReduceMotion ? 0 : (gi * 0.08 + si * 0.04) }}
                  className={cn(
                    'rounded-xl border p-4 transition-all',
                    isApplied
                      ? 'border-success/30 bg-success/[0.03]'
                      : isSelected
                        ? 'border-accent/30 bg-accent/[0.03]'
                        : 'border-edge hover:border-edge-secondary',
                    failError && 'border-danger/30 bg-danger/[0.03]',
                  )}
                >
                  <div className="flex items-start gap-3">
                    <button
                      role="checkbox"
                      aria-checked={isApplied || isSelected}
                      disabled={isApplied}
                      onClick={() => toggle(suggestion.id)}
                      className={cn(
                        'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors',
                        isApplied
                          ? 'border-success/40 bg-success/20'
                          : isSelected
                            ? 'border-accent bg-accent/10'
                            : 'border-edge hover:border-accent/40',
                      )}
                      style={{ minWidth: '20px', minHeight: '20px' }}
                    >
                      {(isApplied || isSelected) && (
                        <Check className={cn('h-3 w-3', isApplied ? 'text-success' : 'text-accent')} />
                      )}
                    </button>
                    <div className="flex-1 space-y-1.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-medium text-content-primary">
                          {suggestion.name}
                        </p>
                        {!suggestion.templateId && (
                          <span className="text-[9px] font-medium text-content-tertiary bg-surface-tertiary px-1.5 py-0.5 rounded-full">
                            Coming soon
                          </span>
                        )}
                        {isApplied && (
                          <span className="text-[9px] font-medium text-success bg-success/10 px-1.5 py-0.5 rounded-full flex items-center gap-0.5">
                            <Check className="h-2.5 w-2.5" /> Created
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-content-tertiary">{suggestion.reason}</p>
                      <div className="text-2xs text-content-tertiary/70">
                        Applies to:{' '}
                        {suggestion.repos.length <= 3 ? (
                          <span className="font-mono">{suggestion.repos.join(', ')}</span>
                        ) : (
                          <>
                            <span className="font-mono">{suggestion.repos.slice(0, 2).join(', ')}</span>{' '}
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
                              <span className="block mt-1 font-mono">
                                {suggestion.repos.slice(2).join(', ')}
                              </span>
                            )}
                          </>
                        )}
                      </div>
                      {suggestion.githubEquivalent && (
                        <>
                          <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                            <div className="rounded-lg bg-danger/[0.04] border border-danger/10 p-2.5">
                              <span className="text-[9px] text-danger/60 block mb-0.5 uppercase tracking-wider font-medium">GitHub Today</span>
                              <span className="text-content-secondary">{suggestion.githubEquivalent.label}</span>
                            </div>
                            <div className="rounded-lg bg-success/[0.04] border border-success/10 p-2.5">
                              <span className="text-[9px] text-success/60 block mb-0.5 uppercase tracking-wider font-medium">TinyOps Policy</span>
                              <span className="text-content-primary font-medium">{suggestion.name}</span>
                            </div>
                          </div>
                          <p className="text-2xs text-content-tertiary/60 mt-1.5">
                            TinyOps policies are independent of GitHub settings. Changes here won&apos;t affect your GitHub rules.
                          </p>
                        </>
                      )}
                      {failError && (
                        <p className="text-2xs text-danger flex items-center gap-1 mt-1">
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          {failError}
                        </p>
                      )}
                    </div>
                    <span className="text-[9px] font-medium text-accent/70 bg-accent/[0.06] border border-accent/10 px-2 py-1 rounded-full shrink-0 flex items-center gap-1" title="Observe mode: watches PRs but won't block merging">
                      <Eye className="h-2.5 w-2.5" />
                      Observe
                    </span>
                  </div>
                </motion.div>
              );
            })}
          </div>
        </div>
      ))}

      {overQuota && (
        <div className="rounded-xl border border-warning/30 bg-warning/[0.04] px-4 py-3 text-xs text-warning">
          Your plan allows {remainingQuota} more {remainingQuota === 1 ? 'policy' : 'policies'}.
          Deselect some to continue, or upgrade for unlimited policies.
        </div>
      )}

      <div className="flex items-center justify-between pt-4 border-t border-edge">
        <button onClick={onSkip} className="text-xs text-content-tertiary hover:text-content-secondary transition-colors">
          Skip. I&apos;ll set up later
        </button>
        <div className="flex items-center gap-2">
          {selectedCount > 0 && !overQuota && (
            <span className="text-2xs text-content-tertiary hidden sm:inline">
              {typeof navigator !== 'undefined' && navigator.platform?.includes('Mac') ? '⌘' : 'Ctrl'}+Enter
            </span>
          )}
          <Button
            size="sm"
            disabled={selectedCount === 0 || overQuota}
            onClick={() => {
              const items = suggestions.filter((s) => selected.has(s.id) && s.templateId !== null);
              onApply(items);
            }}
          >
            {retryMode
              ? `Retry remaining (${selectedCount})`
              : `Apply ${selectedCount} ${selectedCount === 1 ? 'policy' : 'policies'} in observe mode`}
          </Button>
        </div>
      </div>
    </div>
  );
}
