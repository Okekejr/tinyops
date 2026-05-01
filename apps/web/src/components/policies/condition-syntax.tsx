'use client';

import { cn } from '@/lib/utils';
import { CHECK_LABELS, OPERATOR_LABELS } from '@/lib/policy-labels';
import { generatePolicyPreview } from '@/lib/policy-preview';
import type { PolicyConditionGroup } from '@tinyops/shared';

interface ConditionSyntaxProps {
  conditions: PolicyConditionGroup;
  enforcementLevel?: string;
  repos?: string[];
  mode?: 'compact' | 'expanded';
  className?: string;
}

function formatValue(value: string | number | boolean | undefined): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return String(value);
}

export function ConditionSyntax({
  conditions,
  enforcementLevel = 'advisory',
  repos = [],
  mode = 'compact',
  className,
}: ConditionSyntaxProps) {
  const ariaLabel = generatePolicyPreview({
    type: 'pr',
    conditions: { logic: conditions.logic, conditions: conditions.conditions },
    enforcementLevel,
    repos,
  });

  if (mode === 'compact') {
    const parts = conditions.conditions.map((c, i) => {
      const checkLabel = CHECK_LABELS[c.check]?.label ?? c.check;
      const opSymbol = OPERATOR_LABELS[c.operator]?.symbol ?? c.operator;
      const value = formatValue(c.value);
      return (
        <span key={i}>
          {i > 0 && (
            <span className="text-content-secondary uppercase text-[10px] mx-1">
              {conditions.logic}
            </span>
          )}
          <span className="text-content-primary">{checkLabel}</span>
          <span className="text-accent mx-1">{opSymbol}</span>
          {value && <span className="text-warning">{value}</span>}
        </span>
      );
    });

    return (
      <div
        className={cn('font-mono text-2xs truncate', className)}
        aria-label={ariaLabel}
      >
        {parts}
      </div>
    );
  }

  return (
    <div
      className={cn('font-mono text-xs space-y-1', className)}
      aria-label={ariaLabel}
    >
      {conditions.conditions.map((c, i) => {
        const checkLabel = CHECK_LABELS[c.check]?.label ?? c.check;
        const opSymbol = OPERATOR_LABELS[c.operator]?.symbol ?? c.operator;
        const value = formatValue(c.value);
        const keyword = i === 0 ? 'IF' : conditions.logic.toUpperCase();

        return (
          <div key={i} className="flex items-center gap-2">
            <span className="text-content-secondary uppercase w-8 text-right shrink-0 text-[10px]">
              {keyword}
            </span>
            <span className="text-content-primary">{checkLabel}</span>
            <span className="text-accent">{opSymbol}</span>
            {value && <span className="text-warning">{value}</span>}
          </div>
        );
      })}
    </div>
  );
}
