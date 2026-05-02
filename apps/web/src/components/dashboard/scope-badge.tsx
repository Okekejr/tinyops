'use client';

import { X, Info } from 'lucide-react';
import { useRepoContext, ORG_WIDE_PATHS } from '@/contexts/repo-context';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

export function ScopeBadge({ className }: { className?: string }) {
  const { activeRepo, setRepo, isRepoScoped } = useRepoContext();
  const pathname = usePathname();
  const isOrgWide = ORG_WIDE_PATHS.some((p) => pathname.startsWith(p));

  if (!isRepoScoped) return null;

  if (isOrgWide) {
    return (
      <div className={cn('flex items-center gap-2 mb-4 px-3 py-2 rounded-lg bg-surface-secondary/50 border border-edge/30', className)}>
        <Info className="h-3.5 w-3.5 text-content-tertiary shrink-0" />
        <span className="text-xs text-content-tertiary">
          This page shows org-wide data — repo filter does not apply here
        </span>
      </div>
    );
  }

  return (
    <div className={cn('flex items-center gap-2 mb-4', className)}>
      <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-accent/5 border border-accent/15 text-xs text-accent">
        <span>Filtered: {activeRepo}</span>
        <button
          onClick={() => setRepo(null)}
          className="p-0.5 rounded hover:bg-accent/10 transition-colors"
          aria-label="Clear repo filter"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}
