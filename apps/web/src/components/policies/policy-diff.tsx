'use client';

import { useMemo } from 'react';
import { cn } from '@/lib/utils';
import { CHECK_LABELS, OPERATOR_LABELS, ENFORCEMENT_LABELS } from '@/lib/policy-labels';
import type { PolicyConditionGroup } from '@tinyops/shared';

interface DiffLine {
  type: 'unchanged' | 'changed' | 'added' | 'removed';
  before?: string;
  after?: string;
}

interface PolicyDiffProps {
  before: {
    conditions: PolicyConditionGroup;
    enforcementLevel: string;
    repos: string[];
    message?: string;
  };
  after: {
    conditions: PolicyConditionGroup;
    enforcementLevel: string;
    repos: string[];
    message?: string;
  };
  className?: string;
}

function formatCondition(c: { check: string; operator: string; value?: unknown }): string {
  const check = CHECK_LABELS[c.check]?.label ?? c.check;
  const op = OPERATOR_LABELS[c.operator]?.symbol ?? c.operator;
  const val = c.value !== undefined && c.value !== '' ? ` ${c.value}` : '';
  return `${check} ${op}${val}`;
}

function computeDiff(before: PolicyDiffProps['before'], after: PolicyDiffProps['after']): DiffLine[] {
  const lines: DiffLine[] = [];

  const maxConditions = Math.max(
    before.conditions.conditions.length,
    after.conditions.conditions.length,
  );

  for (let i = 0; i < maxConditions; i++) {
    const bc = before.conditions.conditions[i];
    const ac = after.conditions.conditions[i];
    const prefix = i === 0 ? 'IF  ' : `${(i > 0 ? after.conditions.logic : before.conditions.logic).toUpperCase()} `;

    if (!bc && ac) {
      lines.push({ type: 'added', after: `${prefix}${formatCondition(ac)}` });
    } else if (bc && !ac) {
      lines.push({ type: 'removed', before: `${prefix}${formatCondition(bc)}` });
    } else if (bc && ac) {
      const bStr = formatCondition(bc);
      const aStr = formatCondition(ac);
      lines.push({
        type: bStr === aStr ? 'unchanged' : 'changed',
        before: `${prefix}${bStr}`,
        after: `${prefix}${aStr}`,
      });
    }
  }

  const bEnf = ENFORCEMENT_LABELS[before.enforcementLevel] ?? before.enforcementLevel;
  const aEnf = ENFORCEMENT_LABELS[after.enforcementLevel] ?? after.enforcementLevel;
  lines.push({
    type: bEnf === aEnf ? 'unchanged' : 'changed',
    before: `Enforcement: ${bEnf}`,
    after: `Enforcement: ${aEnf}`,
  });

  const bRepos = before.repos.length === 0 ? 'All' : before.repos.join(', ');
  const aRepos = after.repos.length === 0 ? 'All' : after.repos.join(', ');
  lines.push({
    type: bRepos === aRepos ? 'unchanged' : 'changed',
    before: `Repos: ${bRepos}`,
    after: `Repos: ${aRepos}`,
  });

  if (before.message !== after.message) {
    lines.push({
      type: 'changed',
      before: before.message ? `Message: ${before.message}` : undefined,
      after: after.message ? `Message: ${after.message}` : undefined,
    });
  }

  return lines;
}

const BG_MAP = {
  unchanged: '',
  changed: 'bg-warning/10',
  added: 'bg-accent/10',
  removed: 'bg-danger/10',
} as const;

export function PolicyDiff({ before, after, className }: PolicyDiffProps) {
  const lines = useMemo(() => computeDiff(before, after), [before, after]);
  const hasChanges = lines.some((l) => l.type !== 'unchanged');

  if (!hasChanges) {
    return <p className="text-xs text-content-tertiary py-2">No changes detected.</p>;
  }

  return (
    <div className={cn('font-mono text-xs', className)}>
      {/* Side-by-side on desktop, unified on mobile */}
      <div className="hidden md:grid grid-cols-2 gap-px bg-edge rounded-lg overflow-hidden border border-edge">
        <div className="bg-surface-secondary/30 px-3 py-1.5 text-2xs font-medium text-content-tertiary">Before</div>
        <div className="bg-surface-secondary/30 px-3 py-1.5 text-2xs font-medium text-content-tertiary">After</div>
        {lines.map((line, i) => (
          <div key={i} className="contents">
            <div className={cn('px-3 py-1.5 bg-surface-primary', BG_MAP[line.type], line.type === 'removed' && 'line-through opacity-60')}>
              {line.before ?? ''}
            </div>
            <div className={cn('px-3 py-1.5 bg-surface-primary', BG_MAP[line.type])}>
              {line.after ?? ''}
            </div>
          </div>
        ))}
      </div>

      {/* Unified on mobile */}
      <div className="md:hidden space-y-0.5 rounded-lg border border-edge overflow-hidden">
        {lines.map((line, i) => {
          if (line.type === 'unchanged') {
            return (
              <div key={i} className="px-3 py-1.5 text-content-secondary">
                <span className="text-content-tertiary mr-2">&nbsp;</span>{line.after ?? line.before}
              </div>
            );
          }
          return (
            <div key={i}>
              {line.before && (
                <div className={cn('px-3 py-1 bg-danger/10 line-through opacity-60')}>
                  <span className="text-danger mr-2">-</span>{line.before}
                </div>
              )}
              {line.after && (
                <div className={cn('px-3 py-1', line.type === 'added' ? 'bg-accent/10' : 'bg-warning/10')}>
                  <span className="text-accent mr-2">+</span>{line.after}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
