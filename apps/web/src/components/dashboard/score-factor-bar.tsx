'use client';

import { Progress } from '@/components/ui/progress';
import type { ScoreFactor } from '@tinyops/shared';

interface ScoreFactorBarProps {
  factor: ScoreFactor;
}

function getVariant(ratio: number) {
  if (ratio >= 1) return 'default' as const;
  if (ratio >= 0.8) return 'success' as const;
  if (ratio >= 0.5) return 'warning' as const;
  return 'danger' as const;
}

export function ScoreFactorBar({ factor }: ScoreFactorBarProps) {
  const ratio = factor.max > 0 ? factor.earned / factor.max : 0;

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs text-content-primary">{factor.label}</span>
        <span className="text-xs font-mono text-content-secondary">
          {factor.earned}/{factor.max}
        </span>
      </div>
      <Progress
        value={factor.earned}
        max={factor.max}
        variant={getVariant(ratio)}
        size="md"
        aria-label={`${factor.label}: ${factor.earned} of ${factor.max}`}
      />
      <p className="text-2xs text-content-tertiary mt-0.5">{factor.detail}</p>
    </div>
  );
}
