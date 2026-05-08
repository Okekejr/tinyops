'use client';

import { cn } from '@/lib/utils';
import { Tooltip } from '@/components/ui/tooltip';

type HealthStatus = 'healthy' | 'stale' | 'failing' | 'pending' | 'disabled';

interface RuleHealthIndicatorProps {
  lastRunAt: string | null;
  lastStatus: string | null;
  mode: string;
  runCount: number;
}

export function computeHealth(props: RuleHealthIndicatorProps): HealthStatus {
  if (props.mode === 'disabled') return 'disabled';
  if (!props.lastRunAt || props.runCount === 0) return 'pending';

  const hoursSinceRun = (Date.now() - new Date(props.lastRunAt).getTime()) / (1000 * 60 * 60);

  if (props.lastStatus === 'failure' || props.lastStatus === 'timeout') return 'failing';
  if (hoursSinceRun > 24) return 'stale';
  return 'healthy';
}

function formatLastRun(lastRunAt: string | null): string {
  if (!lastRunAt) return '';
  const d = new Date(lastRunAt);
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ', ' +
    d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

const statusConfig: Record<HealthStatus, { color: string; label: string; tooltip: (lastRunAt: string | null) => string }> = {
  healthy: {
    color: 'bg-success',
    label: 'Healthy',
    tooltip: (lastRunAt) => `Evaluated recently with no errors.${lastRunAt ? ` Last run: ${formatLastRun(lastRunAt)}` : ''}`,
  },
  stale: {
    color: 'bg-warning',
    label: 'Stale',
    tooltip: (lastRunAt) => `No evaluation in 24+ hours.${lastRunAt ? ` Last run: ${formatLastRun(lastRunAt)}.` : ''} Check evaluation history below or run a test to diagnose.`,
  },
  failing: {
    color: 'bg-danger',
    label: 'Failing',
    tooltip: (lastRunAt) => `Last evaluation failed or timed out.${lastRunAt ? ` Last run: ${formatLastRun(lastRunAt)}.` : ''} Check evaluation history below for error details, or run a test.`,
  },
  pending: {
    color: 'bg-content-tertiary/40',
    label: 'Pending',
    tooltip: () => 'This rule has not evaluated yet. It will run on its next scheduled interval.',
  },
  disabled: {
    color: 'bg-content-tertiary/40',
    label: 'Disabled',
    tooltip: () => 'This rule is disabled and will not evaluate.',
  },
};

export function RuleHealthIndicator(props: RuleHealthIndicatorProps) {
  const health = computeHealth(props);
  const config = statusConfig[health];

  return (
    <Tooltip content={config.tooltip(props.lastRunAt)}>
      <span
        className="inline-flex items-center gap-1.5"
        aria-label={`Rule health: ${config.label}. ${config.tooltip(props.lastRunAt)}`}
      >
        <span className={cn('h-2 w-2 rounded-full', config.color)} aria-hidden="true" />
        <span className="text-2xs text-content-tertiary">{config.label}</span>
      </span>
    </Tooltip>
  );
}
