'use client';

import { useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ChevronDown } from 'lucide-react';
import { ConfidenceBadge } from './confidence-badge';
import { getSourceConfig } from './source-config';
import { cn } from '@/lib/utils';
import type { AISuggestion, SuggestionSource } from '@tinyops/shared';
import { SUGGESTION_LIMITS } from '@tinyops/shared';

interface FullSuggestionCardProps {
  suggestion: AISuggestion;
  onAccept: (id: string) => void | Promise<void>;
  onCustomize: (suggestion: AISuggestion) => void;
  onDismiss: (id: string, reason?: string) => void;
  onSnooze: (id: string, days: 7 | 14 | 30) => void;
  highlighted?: boolean;
  actionInProgress?: 'accepting' | 'dismissing' | 'snoozing' | null;
  isRolledBack?: boolean;
  exitAction?: 'accepted' | 'dismissed' | 'snoozed' | 'gone' | null;
  acceptDisabled?: boolean;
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

export function FullSuggestionCard({ suggestion, onAccept, onCustomize, onDismiss, onSnooze, highlighted, actionInProgress, isRolledBack, exitAction, acceptDisabled }: FullSuggestionCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [showSnoozeOptions, setShowSnoozeOptions] = useState(false);
  const reducedMotion = useReducedMotion();

  const sourceConfig = getSourceConfig(suggestion.source);
  const SourceIcon = sourceConfig.icon;

  const getExitAnimation = () => {
    if (reducedMotion) return { opacity: 0, height: 0 };
    switch (exitAction) {
      case 'accepted': return { opacity: 0, scale: 1.01, height: 0 };
      case 'dismissed': return { opacity: 0, x: -16, height: 0 };
      case 'snoozed': return { opacity: 0, y: 8, height: 0 };
      case 'gone': return { opacity: 0, height: 0 };
      default: return { opacity: 0, scale: 0.95, height: 0 };
    }
  };

  return (
    <motion.article
      id={suggestion.id}
      layout
      initial={{ opacity: 0, y: reducedMotion ? 0 : 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={getExitAnimation()}
      transition={{ duration: 0.2 }}
      tabIndex={0}
      aria-busy={!!actionInProgress}
      aria-label={`Suggestion: ${suggestion.title}`}
      className={cn(
        'group rounded-xl border border-edge p-4 transition-[border-color,box-shadow] duration-200',
        'hover:border-edge-strong/60',
        'hover:shadow-[0_2px_12px_-4px_rgb(0_0_0/0.3)]',
        'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2',
        categoryTints[suggestion.category],
        highlighted && 'ring-2 ring-accent animate-pulse',
        isRolledBack && 'ring-2 ring-danger animate-pulse',
        actionInProgress && 'opacity-80',
      )}
      onKeyDown={(e) => {
        if (actionInProgress) return;
        if (e.key === 'Enter') onAccept(suggestion.id);
        if (e.key === 'D' && e.shiftKey) { e.preventDefault(); onDismiss(suggestion.id); }
        if (e.key === 'S' && e.shiftKey) { e.preventDefault(); setShowSnoozeOptions(true); }
      }}
    >
      <div className="flex items-start gap-3">
        <div className={cn(
          'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg',
          'border border-edge/50 transition-all duration-200',
          sourceConfig.tint,
          sourceConfig.hoverGlowClass,
        )}>
          <SourceIcon className={cn('h-5 w-5', sourceConfig.iconColor)} aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-2xs font-medium text-content-tertiary">{categoryLabels[suggestion.category]}</span>
            <span className={cn('h-1.5 w-1.5 rounded-full', sourceConfig.dotColor)} aria-hidden="true" />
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

      <div className="mt-3 flex items-center gap-2 flex-wrap">
        <button
          onClick={() => onAccept(suggestion.id)}
          disabled={!!actionInProgress || acceptDisabled}
          aria-describedby={acceptDisabled ? `accept-guard-${suggestion.id}` : undefined}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white transition-all hover:bg-accent/90',
            actionInProgress === 'accepting' && 'bg-accent/80',
            (actionInProgress && actionInProgress !== 'accepting') || acceptDisabled ? 'opacity-50 cursor-not-allowed' : '',
          )}
          aria-keyshortcuts="Enter"
        >
          {actionInProgress === 'accepting' && (
            <svg className="h-3 w-3 animate-spin" viewBox="0 0 16 16" fill="none">
              <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="2" strokeDasharray="28" strokeDashoffset="8" />
            </svg>
          )}
          {actionInProgress === 'accepting' ? 'Creating...' : 'Create rule'}
        </button>
        <button
          onClick={() => onCustomize(suggestion)}
          disabled={!!actionInProgress || acceptDisabled}
          aria-describedby={acceptDisabled ? `accept-guard-${suggestion.id}` : undefined}
          className={cn(
            'rounded-md border border-edge px-3 py-1.5 text-xs font-medium text-content-primary transition-colors hover:bg-surface-secondary',
            (actionInProgress || acceptDisabled) && 'opacity-50 cursor-not-allowed',
          )}
        >
          Customize and create
        </button>
        {acceptDisabled && (
          <span id={`accept-guard-${suggestion.id}`} className="sr-only">
            Another rule is being created. Please wait.
          </span>
        )}
        <button
          onClick={() => onDismiss(suggestion.id)}
          disabled={!!actionInProgress}
          className={cn(
            'rounded-md px-2.5 py-1.5 text-xs text-content-tertiary transition-colors hover:text-content-primary',
            actionInProgress && 'opacity-50 cursor-not-allowed',
          )}
          title={actionInProgress ? 'Action in progress' : undefined}
          aria-keyshortcuts="Shift+D"
        >
          {actionInProgress === 'dismissing' ? 'Dismissing...' : 'Dismiss'}
        </button>
        <div className="relative">
          <button
            onClick={() => setShowSnoozeOptions(!showSnoozeOptions)}
            disabled={!!actionInProgress}
            className={cn(
              'rounded-md px-2.5 py-1.5 text-xs text-content-tertiary transition-colors hover:text-content-primary',
              actionInProgress && 'opacity-50 cursor-not-allowed',
            )}
            title={actionInProgress ? 'Action in progress' : undefined}
            aria-keyshortcuts="Shift+S"
          >
            {actionInProgress === 'snoozing' ? 'Snoozing...' : 'Snooze'}
          </button>
          {showSnoozeOptions && !actionInProgress && (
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
