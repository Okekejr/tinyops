'use client';

import { motion } from 'framer-motion';
import { AlertTriangle, ExternalLink, Moon, RotateCcw, Loader2 } from 'lucide-react';
import type { Finding } from '@/lib/pr-health';
import { RULE_ACTIONS } from '@/lib/pr-health';
import { SnoozePopover } from './snooze-popover';
import { cn } from '@/lib/utils';

interface AlertCardProps {
  finding: Finding;
  index: number;
  onSnooze?: (findingId: string, days: number) => void;
  onDismiss?: (findingId: string) => void;
  onWake?: (findingId: string) => void;
  snoozed?: boolean;
  pending?: boolean;
}

export function AlertCard({ finding: f, index, onSnooze, onDismiss, onWake, snoozed, pending }: AlertCardProps) {
  const actions = RULE_ACTIONS[f.rule];

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index * 0.2, 1), duration: 0.25 }}
      className={cn(
        "flex items-start gap-3 py-3 border-b border-edge last:border-0",
        pending && "pointer-events-none saturate-50",
        snoozed && "bg-surface-secondary/30 rounded-md px-2 -mx-2",
      )}
    >
      {snoozed ? (
        <Moon className="h-4 w-4 text-content-tertiary shrink-0 mt-0.5" />
      ) : (
        <AlertTriangle className="h-4 w-4 text-warning shrink-0 mt-0.5" />
      )}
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
        {snoozed && f.snoozedUntil && (
          <p className="text-2xs text-content-tertiary mt-0.5">
            Resumes {new Date(f.snoozedUntil).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {!snoozed && actions && (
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
        {onSnooze && !snoozed && f.id && (
          <SnoozePopover
            onSnooze={(days) => onSnooze(f.id!, days)}
            disabled={pending}
          />
        )}
        {onDismiss && !snoozed && f.id && (
          <button
            onClick={() => onDismiss(f.id!)}
            className="text-2xs text-content-tertiary hover:text-content-secondary"
          >
            Dismiss
          </button>
        )}
        {onWake && snoozed && f.id && (
          <button
            onClick={() => onWake(f.id!)}
            disabled={pending}
            aria-label={`Restore finding for PR #${f.prNumber} to active alerts`}
            className="text-xs px-2.5 py-1 rounded-md bg-surface-secondary hover:bg-surface-tertiary text-content-secondary transition-colors flex items-center gap-1.5 focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
          >
            {pending ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3" />}
            Restore
          </button>
        )}
      </div>
    </motion.div>
  );
}
