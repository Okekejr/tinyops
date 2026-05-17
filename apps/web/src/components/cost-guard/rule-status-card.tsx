'use client';

import { CheckCircle2, Clock } from 'lucide-react';
import { cn } from '@/lib/utils';

interface RuleStatusCardProps {
  name: string;
  description: string;
  status: 'live' | 'coming_soon';
  unit?: string | null;
  defaultThreshold?: number | null;
  configuredThreshold?: number | null;
}

export function RuleStatusCard({ name, description, status, unit, defaultThreshold, configuredThreshold }: RuleStatusCardProps) {
  const isLive = status === 'live';

  return (
    <div
      className={cn(
        'rounded-lg border border-edge p-4 transition-colors',
        isLive ? 'bg-surface-secondary' : 'bg-surface-secondary/50 opacity-60',
      )}
    >
      <div className="flex items-center gap-2 mb-1.5">
        {isLive ? (
          <CheckCircle2 className="h-3.5 w-3.5 text-success shrink-0" />
        ) : (
          <Clock className="h-3.5 w-3.5 text-content-tertiary shrink-0" />
        )}
        <p className="text-sm font-medium text-content-primary">{name}</p>
      </div>
      <p className="text-xs text-content-tertiary mb-2">{description}</p>
      {isLive && (configuredThreshold ?? defaultThreshold) != null && unit && (
        <p className="text-2xs text-content-tertiary">
          Threshold: {configuredThreshold ?? defaultThreshold} {unit}
        </p>
      )}
      {!isLive && (
        <span className="text-2xs text-content-tertiary bg-surface-tertiary px-2 py-0.5 rounded-full">
          Planned
        </span>
      )}
    </div>
  );
}
