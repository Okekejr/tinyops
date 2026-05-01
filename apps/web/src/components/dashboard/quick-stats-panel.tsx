'use client';

import { Skeleton } from '@/components/ui/skeleton';
import { MiniSparkline } from '@/components/ui/mini-sparkline';
import { TrendDelta } from '@/components/ui/trend-delta';
import { StatusPulse } from '@/components/ui/status-pulse';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import type { PackCategory, DashboardAnalytics } from '@tinyops/shared';
import { formatRelativeTime } from '@/lib/format-relative-time';

interface Zone {
  category: PackCategory;
  label: string;
  activated: boolean;
  ruleCount: number;
  healthStatus: string;
}

interface QuickStatsPanelProps {
  zones: Zone[];
  activePacks: number;
  totalPacks: number;
  loading?: boolean;
  analytics?: DashboardAnalytics | null;
}

function Stat({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-content-secondary">{label}</span>
      <div className="flex items-center gap-2">
        <span className="text-lg font-mono font-semibold text-content-primary">{value}</span>
        {children}
      </div>
    </div>
  );
}

export function QuickStatsPanel({ zones, activePacks, totalPacks, loading, analytics }: QuickStatsPanelProps) {
  if (loading) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5 flex flex-col gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="flex flex-col gap-1">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-6 w-12" />
          </div>
        ))}
      </div>
    );
  }

  const overview = analytics?.overview;
  const trend = analytics?.trend ?? [];
  const trendValues = trend.map((t) => t.total);

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary p-5 flex flex-col justify-between">
      <div className="flex items-center gap-1.5 mb-1">
        <Stat
          label="Checks today"
          value={String(overview?.totalExecutions ?? 0)}
        >
          {trendValues.length > 1 && <MiniSparkline data={trendValues} width={60} height={20} />}
        </Stat>
        <InfoTooltip text="Automated checks that ran against your code or infrastructure" />
      </div>

      <div className="h-px bg-edge/30 my-3" />

      <Stat
        label="Issues caught"
        value={String(overview ? overview.totalExecutions - Math.round(overview.totalExecutions * overview.successRate / 100) : 0)}
      >
        {overview && overview.previousTotal > 0 && (
          <TrendDelta
            current={overview.totalExecutions - Math.round(overview.totalExecutions * overview.successRate / 100)}
            previous={overview.previousTotal - Math.round(overview.previousTotal * overview.previousSuccessRate / 100)}
            format="absolute"
            inverted
          />
        )}
      </Stat>

      <div className="h-px bg-edge/30 my-3" />

      <Stat
        label="Success rate"
        value={`${overview?.successRate ?? 0}%`}
      >
        {overview && overview.previousSuccessRate > 0 && (
          <TrendDelta current={overview.successRate} previous={overview.previousSuccessRate} />
        )}
      </Stat>

      <div className="h-px bg-edge/30 my-3" />

      <div className="flex items-center gap-2">
        <StatusPulse status="active" label="Monitoring" />
        <span className="text-xs text-content-tertiary font-mono">
          {activePacks}/{totalPacks} packs
        </span>
      </div>
    </div>
  );
}
