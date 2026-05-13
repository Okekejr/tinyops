'use client';

import { useState } from 'react';
import { StatusPulse } from '@/components/ui/status-pulse';

interface SystemDegradationBannerProps {
  overall: 'healthy' | 'degraded' | 'critical' | 'unknown';
  primaryMessage: string;
  ctaLabel: string;
  onAction: () => void;
}

export function SystemDegradationBanner({
  overall,
  primaryMessage,
  ctaLabel,
  onAction,
}: SystemDegradationBannerProps) {
  const [dismissed, setDismissed] = useState(false);

  if (overall === 'healthy' || overall === 'unknown' || dismissed) return null;

  const isCritical = overall === 'critical';
  const borderColor = isCritical ? 'border-danger/20' : 'border-warning/20';
  const bgColor = isCritical ? 'bg-danger/[0.03]' : 'bg-warning/[0.03]';

  return (
    <div
      className={`rounded-xl border ${borderColor} ${bgColor} p-3 flex items-center justify-between gap-3`}
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center gap-2">
        <StatusPulse status={isCritical ? 'critical' : 'warning'} size="sm" />
        <span className="text-xs text-content-primary">{primaryMessage}</span>
      </div>
      <div className="flex items-center gap-2">
        <button
          onClick={onAction}
          className="text-xs text-accent hover:text-accent-hover transition-colors"
        >
          {ctaLabel}
        </button>
        <button
          onClick={() => setDismissed(true)}
          className="text-content-tertiary hover:text-content-secondary text-xs"
          aria-label="Dismiss"
        >
          ×
        </button>
      </div>
    </div>
  );
}
