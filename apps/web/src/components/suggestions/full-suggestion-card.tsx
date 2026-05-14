'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import { Github, ChevronDown, Loader2 } from 'lucide-react';
import { ConfidenceBadge } from './confidence-badge';
import { cn } from '@/lib/utils';
import type { AISuggestion, SuggestionSource } from '@tinyops/shared';
import { SUGGESTION_LIMITS } from '@tinyops/shared';

interface FullSuggestionCardProps {
  suggestion: AISuggestion;
  onAccept: (id: string) => void;
  onCustomize: (suggestion: AISuggestion) => void;
  onDismiss: (id: string, reason?: string) => void;
  onSnooze: (id: string, days: 7 | 14 | 30) => void;
  highlighted?: boolean;
  isLoading?: boolean;
}

const sourceLabels: Record<SuggestionSource, string> = {
  github: 'GitHub',
  vercel: 'Vercel',
  supabase: 'Supabase',
};

const categoryTints = {
  problem: 'bg-danger/[0.03] dark:bg-danger/[0.08]',
  optimization: 'bg-accent/[0.03] dark:bg-accent/[0.08]',
  cleanup: 'bg-surface-tertiary/50 dark:bg-surface-tertiary/30',
} as const;

const categoryLabels = {
  problem: 'Problem detected',
  optimization: 'Optimization',
  cleanup: 'Cleanup',
} as const;

export function FullSuggestionCard({ suggestion, onAccept, onCustomize, onDismiss, onSnooze, highlighted, isLoading }: FullSuggestionCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [showSnoozeOptions, setShowSnoozeOptions] = useState(false);

  return (
    <motion.article
      id={suggestion.id}
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.95, height: 0 }}
      transition={{ duration: 0.2 }}
      tabIndex={0}
      className={cn(
        'rounded-xl border border-edge p-4 transition-all',
        'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2',
        categoryTints[suggestion.category],
        highlighted && 'ring-2 ring-accent animate-pulse',
      )}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onAccept(suggestion.id);
        if (e.key === 'D' && e.shiftKey) { e.preventDefault(); onDismiss(suggestion.id); }
        if (e.key === 'S' && e.shiftKey) { e.preventDefault(); setShowSnoozeOptions(true); }
      }}
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface-secondary">
          <Github className="h-5 w-5 text-content-secondary" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-2xs font-medium text-content-tertiary">{categoryLabels[suggestion.category]}</span>
            <span className="text-2xs text-content-quaternary">{sourceLabels[suggestion.source]}</span>
          </div>
          <h3 className="text-sm font-semibold text-content-primary">{suggestion.title}</h3>
          <p className="mt-1 text-xs text-content-secondary line-clamp-2">{suggestion.reason}</p>
          <div className="mt-2 flex items-center gap-2">
            <ConfidenceBadge confidence={suggestion.confidence} confidenceReason={suggestion.confidenceReason} />
            {suggestion.evidence && (
              <span className="text-2xs text-content-tertiary">
                Scanned {new Date(suggestion.evidence.scannedAt).toLocaleDateString()}
              </span>
            )}
          </div>
        </div>
      </div>

      {expanded && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          className="mt-3 border-t border-edge pt-3"
        >
          <p className="text-xs text-content-secondary mb-2">
            <span className="font-medium">Why this suggestion?</span>{' '}
            {suggestion.confidenceReason ?? `Confidence: ${suggestion.confidence}%`}
          </p>
          {suggestion.evidence?.sourceUrl && (
            <a
              href={suggestion.evidence.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-2xs text-accent hover:underline"
            >
              View source data
            </a>
          )}
          <div className="mt-2 inline-flex items-center gap-1 rounded-md bg-surface-secondary px-2 py-1 text-2xs text-content-secondary">
            Creates a rule in observe mode — watches but doesn&apos;t block anything
          </div>
        </motion.div>
      )}

      <div className={cn('mt-3 flex items-center gap-2 flex-wrap', isLoading && 'pointer-events-none opacity-50')} aria-disabled={isLoading}>
        <button
          onClick={() => onAccept(suggestion.id)}
          disabled={isLoading}
          className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-accent/90 disabled:opacity-50"
          aria-keyshortcuts="Enter"
        >
          {isLoading && <Loader2 className="h-3 w-3 animate-spin" />}
          Create rule
        </button>
        <button
          onClick={() => onCustomize(suggestion)}
          disabled={isLoading}
          className="rounded-md border border-edge px-3 py-1.5 text-xs font-medium text-content-primary transition-colors hover:bg-surface-secondary disabled:opacity-50"
        >
          Customize and create
        </button>
        <button
          onClick={() => onDismiss(suggestion.id)}
          disabled={isLoading}
          className="rounded-md px-2.5 py-1.5 text-xs text-content-tertiary transition-colors hover:text-content-primary disabled:opacity-50"
          aria-keyshortcuts="Shift+D"
        >
          Dismiss
        </button>
        <div className="relative">
          <button
            onClick={() => setShowSnoozeOptions(!showSnoozeOptions)}
            disabled={isLoading}
            className="rounded-md px-2.5 py-1.5 text-xs text-content-tertiary transition-colors hover:text-content-primary disabled:opacity-50"
            aria-keyshortcuts="Shift+S"
          >
            Snooze
          </button>
          {showSnoozeOptions && (
            <div className="absolute top-full left-0 mt-1 rounded-lg border border-edge bg-surface-primary shadow-lg p-1 z-10">
              {SUGGESTION_LIMITS.SNOOZE_OPTIONS.map((days) => (
                <button
                  key={days}
                  onClick={() => { onSnooze(suggestion.id, days); setShowSnoozeOptions(false); }}
                  className="block w-full rounded-md px-3 py-1.5 text-left text-xs text-content-secondary hover:bg-surface-secondary"
                >
                  {days} days
                </button>
              ))}
            </div>
          )}
        </div>
        <button
          onClick={() => setExpanded(!expanded)}
          className="ml-auto flex items-center gap-1 rounded-md px-2 py-1 text-2xs text-content-tertiary hover:text-content-primary"
        >
          {expanded ? 'Less' : 'Details'}
          <ChevronDown className={cn('h-3 w-3 transition-transform', expanded && 'rotate-180')} />
        </button>
      </div>
    </motion.article>
  );
}
