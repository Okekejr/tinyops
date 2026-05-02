'use client';

import { AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';

interface EvaluationConfidenceBannerProps {
  evaluated: number;
  total: number;
}

export function EvaluationConfidenceBanner({ evaluated, total }: EvaluationConfidenceBannerProps) {
  if (evaluated >= total) return null;

  const failed = total - evaluated;
  const isCritical = failed > total / 2;

  return (
    <div
      className={cn(
        'rounded-xl border p-4 flex items-start gap-3',
        isCritical
          ? 'border-danger/20 bg-danger/5'
          : 'border-warning/20 bg-warning/5',
      )}
      role="alert"
      aria-label={`${evaluated} of ${total} policies evaluated successfully`}
    >
      <AlertTriangle
        className={cn('h-4 w-4 shrink-0 mt-0.5', isCritical ? 'text-danger' : 'text-warning')}
      />
      <div>
        <p className={cn('text-sm font-medium', isCritical ? 'text-danger' : 'text-warning')}>
          {isCritical
            ? `System error: ${failed} of ${total} policies could not evaluate`
            : `${evaluated} of ${total} policies evaluated. ${failed} could not be checked.`}
        </p>
        <p className="text-xs text-content-tertiary mt-1">
          {isCritical
            ? 'This PR was not fully checked. Contact your TinyOps admin.'
            : 'Some checks were auto-passed to keep your PR unblocked.'}
        </p>
      </div>
    </div>
  );
}
