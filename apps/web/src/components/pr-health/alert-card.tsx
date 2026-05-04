'use client';

import { motion } from 'framer-motion';
import { AlertTriangle, ExternalLink } from 'lucide-react';
import type { Finding } from '@/lib/pr-health';
import { RULE_ACTIONS } from '@/lib/pr-health';
import { SnoozePopover } from './snooze-popover';
import { cn } from '@/lib/utils';

interface AlertCardProps {
  finding: Finding;
  index: number;
  onSnooze?: (findingId: string, days: number) => void;
  onDismiss?: (findingId: string) => void;
  pending?: boolean;
}

export function AlertCard({ finding: f, index, onSnooze, onDismiss, pending }: AlertCardProps) {
  const actions = RULE_ACTIONS[f.rule];

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.2, duration: 0.25 }}
      className={cn(
        "flex items-start gap-3 py-3 border-b border-edge last:border-0",
        pending && "opacity-50 pointer-events-none",
      )}
    >
      <AlertTriangle className="h-4 w-4 text-warning shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0">
        <a
          href={f.url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm font-medium text-content-primary hover:text-accent transition-colors"
        >
          PR #{f.prNumber} &ldquo;{f.prTitle}&rdquo;
          <ExternalLink className="inline h-3 w-3 ml-1 opacity-50" />
        </a>
        <p className="text-xs text-content-tertiary">
          {actions?.label ?? f.rule}: {f.detail} · @{f.author}
        </p>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {actions && (
          <button className="text-2xs text-accent hover:underline">
            {actions.primary}
          </button>
        )}
        <a
          href={f.url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-2xs text-content-tertiary hover:text-content-secondary"
        >
          View PR
        </a>
        {onSnooze && f.rule === 'stale_pr' && f.id && (
          <SnoozePopover
            onSnooze={(days) => onSnooze(f.id!, days)}
            disabled={pending}
          />
        )}
        {onDismiss && f.id && (
          <button
            onClick={() => onDismiss(f.id!)}
            className="text-2xs text-content-tertiary hover:text-content-secondary"
          >
            Dismiss
          </button>
        )}
      </div>
    </motion.div>
  );
}
