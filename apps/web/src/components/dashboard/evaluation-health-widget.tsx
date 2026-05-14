'use client';

import Link from 'next/link';
import { StatusPulse } from '@/components/ui/status-pulse';
import { StatBar } from '@/components/ui/stat-bar';
import { WidgetErrorBoundary } from '@/components/ui/widget-error-boundary';

interface EvaluationHealthWidgetProps {
  evalHealth: number;
  evalFailures: number;
  evalTotal: number;
  loading?: boolean;
}

export function EvaluationHealthWidget({ evalHealth, evalFailures, evalTotal, loading }: EvaluationHealthWidgetProps) {
  if (!loading && (!evalFailures || evalFailures === 0)) return null;

  if (loading) {
    return (
      <div className="col-span-full">
        <div className="rounded-xl border border-edge bg-surface p-4 h-24 animate-pulse bg-surface-secondary/50" />
      </div>
    );
  }

  return (
    <div className="col-span-full">
      <WidgetErrorBoundary>
        <div className="rounded-xl border border-edge bg-surface p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-body-sm font-medium">Check Pipeline</h3>
            <StatusPulse status={evalHealth < 95 ? 'critical' : 'warning'} size="sm" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-heading-lg font-mono tabular-nums">
              {evalTotal - evalFailures}
            </span>
            <span className="text-caption text-content-tertiary">checked</span>
            <span className="text-body-sm text-danger font-mono">{evalFailures} failed</span>
          </div>
          <StatBar stats={[
            { label: 'Success', value: `${evalHealth}%`, variant: evalHealth >= 99 ? 'success' : 'warning' },
            { label: 'Failed', value: String(evalFailures), variant: 'danger' },
          ]} />
          <div className="mt-3 flex gap-2">
            <Link href="/settings?tab=webhooks&filter=evaluation_failed" className="text-caption text-accent-text hover:underline">
              View failures
            </Link>
          </div>
        </div>
      </WidgetErrorBoundary>
    </div>
  );
}
