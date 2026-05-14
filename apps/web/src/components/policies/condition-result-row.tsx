import { Check, X, AlertTriangle, AlertCircle } from 'lucide-react';
import type { ConditionEvalResult } from '@tinyops/shared';

interface ConditionResultRowProps {
  result: ConditionEvalResult;
}

export function ConditionResultRow({ result }: ConditionResultRowProps) {
  if (result.typeMismatch) {
    return (
      <div className="flex items-start gap-2 rounded-md bg-warning/5 px-3 py-2">
        <AlertCircle className="h-3.5 w-3.5 text-warning shrink-0 mt-0.5" aria-label="Type mismatch error" />
        <div className="min-w-0">
          <p className="text-xs text-content-primary">
            {result.condition.provider}:{result.condition.check}
            <span className="ml-2 text-content-tertiary">type mismatch</span>
          </p>
          <p className="text-2xs text-content-tertiary mt-0.5">
            {result.typeMismatch.message}
          </p>
        </div>
      </div>
    );
  }

  if (result.dataUnavailable) {
    return (
      <div className="flex items-start gap-2 rounded-md bg-warning/5 px-3 py-2">
        <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0 mt-0.5" aria-label="Data unavailable" />
        <div className="min-w-0">
          <p className="text-xs text-content-primary">
            {result.condition.provider}:{result.condition.check}
            <span className="ml-2 text-content-tertiary">data unavailable</span>
          </p>
          <p className="text-2xs text-content-tertiary mt-0.5">
            {result.message}
          </p>
        </div>
      </div>
    );
  }

  const Icon = result.passed ? Check : X;
  const iconColor = result.passed ? 'text-success' : 'text-danger';

  return (
    <div className="flex items-start gap-2 px-3 py-1.5">
      <Icon className={`h-3.5 w-3.5 ${iconColor} shrink-0 mt-0.5`} aria-label={result.passed ? 'Passed' : 'Failed'} />
      <div className="min-w-0">
        <p className="text-xs text-content-primary">
          {result.condition.check}
          <span className="ml-2 font-mono text-2xs text-content-tertiary">
            {result.actualValue !== null ? String(result.actualValue) : '—'}
          </span>
        </p>
        {!result.passed && (
          <p className="text-2xs text-content-tertiary mt-0.5">{result.message}</p>
        )}
      </div>
    </div>
  );
}
