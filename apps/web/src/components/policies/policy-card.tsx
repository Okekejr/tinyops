'use client';

import { useState } from 'react';
import { Eye, Copy, Pause, Play, Trash2, MoreHorizontal } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Tooltip } from '@/components/ui/tooltip';
import { EnforcementBadge } from '@/components/ui/enforcement-badge';
import { ConditionSyntax } from '@/components/policies/condition-syntax';
import type { Policy } from '@tinyops/shared';
import type { HealthState } from '@/lib/policy-health';
import { formatRelative } from '@/lib/format-time';

interface PolicyCardProps {
  policy: Policy;
  health: HealthState;
  confidence?: number | null;
  onClick?: () => void;
  onToggle?: () => void;
  onDelete?: () => void;
  onDuplicate?: () => void;
  selected?: boolean;
  showActions?: boolean;
  compact?: boolean;
}

export function PolicyCard({
  policy,
  health,
  confidence,
  onClick,
  onToggle,
  onDelete,
  onDuplicate,
  selected = false,
  showActions = true,
  compact = false,
}: PolicyCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const passRate = policy.evaluationCount > 0
    ? Math.round((policy.passCount / policy.evaluationCount) * 100)
    : null;

  return (
    <div
      role="listitem"
      aria-label={`${policy.name}, ${health.label}, enforcement: ${policy.enforcementLevel === 'advisory' ? 'Observe' : policy.enforcementLevel === 'block' ? 'Require' : 'Warn'}${passRate !== null ? `, compliance: ${passRate}%` : ''}`}
      className={cn(
        'relative rounded-xl border border-edge p-4 transition-colors duration-150',
        'bg-surface-secondary/30 hover:bg-interactive-hover',
        'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface-primary',
        selected && 'ring-2 ring-accent/30',
        !policy.isActive && 'opacity-60',
      )}
    >
      <button
        onClick={onClick}
        className="absolute inset-0 rounded-xl z-0 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface-primary"
        aria-label={`View ${policy.name}`}
        tabIndex={0}
      />

      {/* Row 1: Name + Enforcement + Actions */}
      <div className="relative z-10 flex items-center gap-2 pointer-events-none">
        <Tooltip content={health.tooltip}>
          <div className="pointer-events-auto">
            <div className={cn('h-2.5 w-2.5 rounded-full shrink-0', health.dotClass)} />
          </div>
        </Tooltip>
        {policy.errorCount > 0 && (
          <span className="text-2xs text-warning font-medium pointer-events-auto">
            {policy.errorCount} error{policy.errorCount === 1 ? '' : 's'}
          </span>
        )}
        <span className="text-sm font-medium text-content-primary truncate flex-1">
          {policy.name}
        </span>
        {confidence !== undefined && (
          <Tooltip content={confidence === null ? 'No evaluations yet — confidence will appear after this policy runs on a PR' : `${confidence}% evaluation confidence (24h)`}>
            <span className={cn(
              'text-2xs font-mono shrink-0',
              confidence === null ? 'text-content-tertiary' : confidence >= 95 ? 'text-emerald-500' : confidence >= 80 ? 'text-amber-500' : 'text-red-500',
            )}>
              {confidence === null ? '—' : `${confidence}%`}
            </span>
          </Tooltip>
        )}
        <EnforcementBadge level={policy.enforcementLevel} className="pointer-events-auto" />
        {(policy as { errorBehavior?: string }).errorBehavior === 'block' && (
          <span className="rounded-full bg-danger/10 px-2 py-0.5 text-2xs font-medium text-danger">
            Strict
          </span>
        )}
        {(policy as { errorBehavior?: string }).errorBehavior === 'require_manual' && (
          <span className="rounded-full bg-warning/10 px-2 py-0.5 text-2xs font-medium text-warning">
            Manual review
          </span>
        )}
        {showActions && (
          <div className="relative pointer-events-auto">
            <button
              onClick={(e) => { e.stopPropagation(); setMenuOpen(!menuOpen); }}
              className="flex h-9 w-9 min-h-[44px] min-w-[44px] items-center justify-center rounded-lg hover:bg-surface-secondary text-content-tertiary hover:text-content-secondary transition-colors opacity-0 group-hover:opacity-100 focus:opacity-100 focus-visible:ring-2 focus-visible:ring-accent focus-visible:opacity-100"
              aria-label="Policy actions"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
            {menuOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} onKeyDown={(e) => { if (e.key === 'Escape') setMenuOpen(false); }} />
                <div className="absolute right-0 top-full z-50 mt-1 w-40 rounded-lg border border-edge bg-surface-elevated shadow-lg py-1">
                  <button
                    onClick={(e) => { e.stopPropagation(); setMenuOpen(false); onClick?.(); }}
                    className="flex w-full items-center gap-2 px-3 py-2 min-h-[44px] text-xs text-content-secondary hover:bg-surface-secondary transition-colors focus-visible:bg-surface-secondary outline-none"
                  >
                    <Eye className="h-3.5 w-3.5" /> View details
                  </button>
                  <button
                    onClick={(e) => { e.stopPropagation(); setMenuOpen(false); onDuplicate?.(); }}
                    className="flex w-full items-center gap-2 px-3 py-2 min-h-[44px] text-xs text-content-secondary hover:bg-surface-secondary transition-colors focus-visible:bg-surface-secondary outline-none"
                  >
                    <Copy className="h-3.5 w-3.5" /> Duplicate
                  </button>
                  <button
                    onClick={(e) => { e.stopPropagation(); setMenuOpen(false); onToggle?.(); }}
                    className="flex w-full items-center gap-2 px-3 py-2 min-h-[44px] text-xs text-content-secondary hover:bg-surface-secondary transition-colors focus-visible:bg-surface-secondary outline-none"
                  >
                    {policy.isActive ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    {policy.isActive ? 'Pause' : 'Activate'}
                  </button>
                  <button
                    onClick={(e) => { e.stopPropagation(); setMenuOpen(false); onDelete?.(); }}
                    className="flex w-full items-center gap-2 px-3 py-2 min-h-[44px] text-xs text-danger hover:bg-danger/5 transition-colors focus-visible:bg-danger/5 outline-none"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Row 2: Meta */}
      <div className="relative z-10 flex items-center gap-2 mt-1.5 pointer-events-none">
        <span className="text-2xs text-content-tertiary uppercase tracking-wide">
          {policy.type === 'pr' ? 'PR' : policy.type}
        </span>
        <span className="text-content-tertiary">·</span>
        <span className="text-2xs text-content-tertiary">
          {policy.repos.length === 0 ? 'All repos' : `${policy.repos.length} repo${policy.repos.length === 1 ? '' : 's'}`}
        </span>
        <span className="text-content-tertiary">·</span>
        <span className="text-2xs text-content-tertiary">
          {formatRelative(policy.createdAt)}
        </span>
      </div>

      {/* Row 3: Conditions (hidden on mobile) */}
      {!compact && (
        <div className="relative z-10 mt-2 hidden md:block pointer-events-none">
          <ConditionSyntax
            conditions={policy.conditions}
            enforcementLevel={policy.enforcementLevel}
            repos={policy.repos}
            mode="compact"
          />
        </div>
      )}

      {/* Row 4: Compliance bar + checks + recency */}
      {!compact && policy.evaluationCount > 0 && (
        <div className="relative z-10 flex items-center gap-3 mt-2 pointer-events-none">
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <div className="h-1.5 w-16 rounded-full bg-surface-secondary overflow-hidden hidden md:block">
              <div
                className="h-full rounded-full bg-accent"
                style={{ width: `${passRate ?? 0}%` }}
              />
            </div>
            {policy.errorCount > 0 ? (
              <Tooltip content={`Excludes ${policy.errorCount} evaluations that could not complete`}>
                <span className="text-2xs font-mono text-content-secondary">
                  {passRate}%*
                </span>
              </Tooltip>
            ) : (
              <span className="text-2xs font-mono text-content-secondary">
                {passRate}%
              </span>
            )}
          </div>
          <span className="text-2xs text-content-tertiary">
            {policy.evaluationCount} check{policy.evaluationCount === 1 ? '' : 's'}
          </span>
          {policy.lastEvaluatedAt && (
            <>
              <span className="text-content-tertiary">·</span>
              <span className="text-2xs text-content-tertiary">
                Last: {formatRelative(policy.lastEvaluatedAt)}
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
}
