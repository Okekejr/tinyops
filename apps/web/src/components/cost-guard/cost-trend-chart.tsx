'use client';

import dynamic from 'next/dynamic';
import type { TrendPoint } from '@tinyops/shared';
import { Skeleton } from '@/components/ui/skeleton';

const ChartInner = dynamic(() => import('./cost-trend-chart-inner'), { ssr: false });

interface CostTrendChartProps {
  data: TrendPoint[];
  loading?: boolean;
}

export function CostTrendChart({ data, loading }: CostTrendChartProps) {
  if (loading) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5">
        <Skeleton className="h-5 w-32 mb-4" />
        <Skeleton className="h-[240px] w-full rounded-lg" />
      </div>
    );
  }

  if (data.length === 0) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5 flex items-center justify-center min-h-[300px]">
        <p className="text-sm text-content-tertiary">No execution data for this period.</p>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary p-5">
      <p className="text-xs font-medium uppercase tracking-wider text-content-tertiary mb-4">
        Execution Trend
      </p>
      <ChartInner data={data} />
    </div>
  );
}
