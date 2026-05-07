'use client';

import { ArrowUpRight, ShieldCheck } from 'lucide-react';
import type { AffectedPR } from '@tinyops/shared';
import { cn } from '@/lib/utils';

interface AffectedPRRowProps {
  pr: AffectedPR;
}

function formatRelativeTime(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function AffectedPRRow({ pr }: AffectedPRRowProps) {
  const repoShort = pr.repo.split('/').pop() ?? pr.repo;

  return (
    <div className="flex items-center justify-between gap-2 py-1.5 px-2 rounded-md hover:bg-surface-secondary/50 transition-colors">
      <div className="flex items-center gap-2 min-w-0">
        <span className={cn(
          'h-2 w-2 rounded-full flex-shrink-0',
          pr.retroChecked ? 'bg-accent' : 'bg-status-warning',
        )} />
        <span className="text-xs text-content-tertiary font-mono truncate max-w-[80px]">{repoShort}</span>
        <a
          href={pr.prUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm font-medium text-content-primary hover:underline underline-offset-2"
        >
          #{pr.prNumber}
        </a>
        {pr.prTitle && (
          <span className="text-xs text-content-secondary truncate max-w-[200px]">{pr.prTitle}</span>
        )}
      </div>

      <div className="flex items-center gap-2 flex-shrink-0">
        {pr.retroChecked ? (
          <span className="flex items-center gap-1 text-xs text-accent">
            <ShieldCheck className="h-3.5 w-3.5" />
            Verified
          </span>
        ) : (
          <span className="text-xs text-status-warning">Unverified</span>
        )}
        <span className="text-2xs text-content-tertiary" title={new Date(pr.receivedAt).toISOString()}>{formatRelativeTime(pr.receivedAt)}</span>
        <a href={pr.prUrl} target="_blank" rel="noopener noreferrer" className="text-content-tertiary hover:text-content-primary">
          <ArrowUpRight className="h-3.5 w-3.5" />
        </a>
      </div>
    </div>
  );
}
