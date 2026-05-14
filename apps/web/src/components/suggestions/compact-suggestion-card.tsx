'use client';

import { motion } from 'framer-motion';
import { Github } from 'lucide-react';
import { ConfidenceBadge } from './confidence-badge';
import { cn } from '@/lib/utils';
import type { AISuggestion, SuggestionSource } from '@tinyops/shared';

interface CompactSuggestionCardProps {
  suggestion: AISuggestion;
  onAccept: (id: string) => void;
  onDismiss: (id: string) => void;
}

const sourceIcons: Record<SuggestionSource, { icon: typeof Github; label: string }> = {
  github: { icon: Github, label: 'GitHub' },
  vercel: { icon: Github, label: 'Vercel' },
  supabase: { icon: Github, label: 'Supabase' },
};

const categoryTints = {
  problem: 'bg-danger/[0.03] dark:bg-danger/[0.08]',
  optimization: 'bg-accent/[0.03] dark:bg-accent/[0.08]',
  cleanup: 'bg-surface-tertiary/50 dark:bg-surface-tertiary/30',
} as const;

export function CompactSuggestionCard({ suggestion, onAccept, onDismiss }: CompactSuggestionCardProps) {
  const sourceInfo = sourceIcons[suggestion.source];
  const Icon = sourceInfo.icon;

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.95, height: 0, marginBottom: 0 }}
      transition={{ duration: 0.2 }}
      className={cn(
        'rounded-lg border border-edge p-3 transition-colors hover:border-accent/20',
        'focus-within:ring-2 focus-within:ring-accent focus-within:ring-offset-2',
        categoryTints[suggestion.category],
      )}
      role="article"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onAccept(suggestion.id);
        if (e.key === 'D' && e.shiftKey) { e.preventDefault(); onDismiss(suggestion.id); }
      }}
    >
      <div className="flex items-start gap-2.5">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-secondary">
          <Icon className="h-4 w-4 text-content-secondary" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-content-primary line-clamp-2">{suggestion.title}</p>
          <div className="mt-1 flex items-center gap-2">
            <ConfidenceBadge confidence={suggestion.confidence} confidenceReason={suggestion.confidenceReason} />
            <span className="text-2xs text-content-tertiary">{sourceInfo.label}</span>
          </div>
        </div>
      </div>
      <div className="mt-2.5 flex items-center gap-2">
        <button
          onClick={() => onAccept(suggestion.id)}
          className="rounded-md bg-accent px-2.5 py-1 text-2xs font-medium text-white transition-colors hover:bg-accent/90"
          aria-keyshortcuts="Enter"
        >
          Create rule
        </button>
        <button
          onClick={() => onDismiss(suggestion.id)}
          className="rounded-md px-2 py-1 text-2xs text-content-tertiary transition-colors hover:text-content-primary"
          aria-keyshortcuts="Shift+D"
        >
          Dismiss
        </button>
      </div>
    </motion.div>
  );
}
