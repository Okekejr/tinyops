'use client';

import { HealthScoreGauge } from '@/components/pr-health/health-score-gauge';
import { Skeleton } from '@/components/ui/skeleton';
import { motion } from 'framer-motion';
import type { PackCategory } from '@tinyops/shared';

interface Zone {
  category: PackCategory;
  label: string;
  activated: boolean;
  healthStatus: string;
}

interface ProtectionScoreProps {
  score: number;
  zones: Zone[];
  totalPacks: number;
  activePacks: number;
  loading?: boolean;
}

const statusColors: Record<string, string> = {
  healthy: 'text-success',
  attention: 'text-warning',
  critical: 'text-danger',
  inactive: 'text-content-tertiary',
};

export function ProtectionScore({ score, zones, totalPacks, activePacks, loading }: ProtectionScoreProps) {
  if (loading) {
    return (
      <div className="flex flex-col items-center gap-4 py-6">
        <Skeleton className="h-[120px] w-[120px] rounded-full" />
        <div className="flex items-center gap-3">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-4 w-16" />
        </div>
      </div>
    );
  }

  const allHealthy = zones.filter((z) => z.activated).every((z) => z.healthStatus === 'healthy');

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ type: 'spring', stiffness: 200, damping: 20 }}
      className="flex flex-col items-center gap-4 py-6"
    >
      <div role="meter" aria-valuenow={score} aria-valuemin={0} aria-valuemax={100} aria-label={`Protection Score: ${score} out of 100`}>
        <HealthScoreGauge score={score} size="lg" />
      </div>

      <div className="flex items-center gap-3 flex-wrap justify-center">
        {zones.map((zone) => (
          <span
            key={zone.category}
            className={`text-xs font-medium ${zone.activated ? statusColors[zone.healthStatus] ?? 'text-content-tertiary' : 'text-content-tertiary'}`}
          >
            {zone.label}: {zone.activated ? zone.healthStatus : '--'}
          </span>
        ))}
      </div>

      {activePacks > 0 && activePacks < totalPacks && allHealthy && (
        <p className="text-xs text-content-tertiary">
          All active protections healthy
        </p>
      )}
    </motion.div>
  );
}
