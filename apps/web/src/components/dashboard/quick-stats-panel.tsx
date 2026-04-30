'use client';

import { Skeleton } from '@/components/ui/skeleton';
import type { PackCategory } from '@tinyops/shared';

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
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-content-secondary">{label}</span>
      <span className="text-lg font-mono font-semibold text-content-primary">{value}</span>
    </div>
  );
}

export function QuickStatsPanel({ zones, activePacks, totalPacks, loading }: QuickStatsPanelProps) {
  if (loading) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5 flex flex-col gap-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="flex flex-col gap-1">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-6 w-12" />
          </div>
        ))}
      </div>
    );
  }

  const totalRules = zones.reduce((sum, z) => sum + z.ruleCount, 0);
  const activeZones = zones.filter((z) => z.healthStatus !== 'inactive').length;

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary p-5 flex flex-col justify-between">
      <Stat label="Active Rules" value={String(totalRules)} />
      <div className="h-px bg-edge/30 my-3" />
      <Stat label="Active Packs" value={`${activePacks} / ${totalPacks}`} />
      <div className="h-px bg-edge/30 my-3" />
      <Stat label="Protection Zones" value={String(activeZones)} />
    </div>
  );
}
