'use client';

import { cn } from '@/lib/utils';
import { Tooltip } from '@/components/ui/tooltip';
import type { PolicyEvaluation } from '@tinyops/shared';

interface EvaluationTimelineProps {
  evaluations: PolicyEvaluation[];
  onTickClick?: (evaluationId: string) => void;
}

export function EvaluationTimeline({ evaluations, onTickClick }: EvaluationTimelineProps) {
  if (evaluations.length < 5) return null;

  const getTickColor = (eval_: PolicyEvaluation) => {
    if (eval_.status === 'validation_error') return 'bg-danger';
    if (eval_.status === 'error' || eval_.status === 'timeout') return 'bg-warning';
    if (eval_.status === 'circuit_breaker_skip') return 'bg-content-tertiary';
    return eval_.passed ? 'bg-success' : 'bg-danger';
  };

  const getTickLabel = (eval_: PolicyEvaluation) => {
    if (eval_.status === 'validation_error') return 'Validation failed — edit and re-save policy';
    if (eval_.status === 'error') return `Error: ${eval_.errorMessage?.slice(0, 60) ?? 'Unknown'}`;
    if (eval_.status === 'timeout') return 'Timed out';
    if (eval_.status === 'circuit_breaker_skip') return 'Circuit breaker skip';
    return eval_.passed ? 'Passed' : 'Failed';
  };

  const errorClusters: Array<{ start: number; end: number }> = [];
  let clusterStart: number | null = null;
  evaluations.forEach((e, i) => {
    const isError = e.status === 'error' || e.status === 'timeout' || e.status === 'validation_error';
    if (isError && clusterStart === null) clusterStart = i;
    if (!isError && clusterStart !== null) {
      if (i - clusterStart >= 3) errorClusters.push({ start: clusterStart, end: i - 1 });
      clusterStart = null;
    }
  });
  if (clusterStart !== null && evaluations.length - clusterStart >= 3) {
    errorClusters.push({ start: clusterStart, end: evaluations.length - 1 });
  }

  return (
    <div
      className="relative w-full h-8 rounded-lg bg-surface-secondary border border-edge overflow-x-auto"
      role="group"
      aria-label={`Evaluation timeline: ${evaluations.length} evaluations`}
      style={{ minWidth: Math.max(evaluations.length * 8, 200) }}
    >
      {errorClusters.map((cluster, i) => {
        const left = (cluster.start / evaluations.length) * 100;
        const width = ((cluster.end - cluster.start + 1) / evaluations.length) * 100;
        return (
          <div
            key={i}
            className="absolute top-0 bottom-0 bg-warning/10"
            style={{ left: `${left}%`, width: `${width}%` }}
          />
        );
      })}

      {evaluations.map((eval_, i) => (
        <Tooltip key={eval_.id} content={getTickLabel(eval_)}>
          <button
            onClick={() => onTickClick?.(eval_.id)}
            className="absolute top-1 bottom-1 w-[3px] rounded-full transition-opacity hover:opacity-80"
            style={{ left: `${(i / evaluations.length) * 100}%` }}
            aria-label={getTickLabel(eval_)}
          >
            <div className={cn('w-full h-full rounded-full', getTickColor(eval_))} />
          </button>
        </Tooltip>
      ))}
    </div>
  );
}
