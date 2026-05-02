'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import { X } from 'lucide-react';
import type { ScoreImprovement } from '@tinyops/shared';

interface ScoreImprovementCardProps {
  improvement: ScoreImprovement;
  onDismiss?: (id: string) => void;
}

export function ScoreImprovementCard({ improvement, onDismiss }: ScoreImprovementCardProps) {
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, height: 0, marginBottom: 0, overflow: 'hidden' }}
      transition={{ duration: 0.2 }}
      className="rounded-xl border border-edge bg-surface-secondary p-4 transition-all hover:border-accent/20 hover:shadow-[var(--glow-accent)]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <span className="inline-flex items-center rounded-md bg-accent/[0.08] px-2 py-0.5 text-xs font-mono font-semibold text-accent">
              +{improvement.points} pts
            </span>
          </div>
          <p className="text-sm font-medium text-content-primary">{improvement.title}</p>
          <p className="text-xs text-content-secondary line-clamp-1 mt-0.5">{improvement.description}</p>
          <div className="flex items-center gap-3 mt-2">
            <Link
              href={improvement.actionHref}
              className="text-xs font-medium text-accent hover:text-accent-muted transition-colors"
            >
              Create
            </Link>
            {improvement.dismissible && onDismiss && (
              <button
                onClick={() => onDismiss(improvement.id)}
                className="text-xs text-content-tertiary hover:text-content-secondary transition-colors"
              >
                Not relevant
              </button>
            )}
          </div>
        </div>
        {improvement.dismissible && onDismiss && (
          <button
            onClick={() => onDismiss(improvement.id)}
            className="shrink-0 p-1 text-content-tertiary hover:text-content-secondary transition-colors"
            aria-label={`Dismiss "${improvement.title}"`}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </motion.div>
  );
}
