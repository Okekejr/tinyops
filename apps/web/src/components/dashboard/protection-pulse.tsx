'use client';

import { useState } from 'react';
import { ChevronDown, Activity } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { DashboardAnalytics, DashboardSummary } from '@tinyops/shared';

interface ProtectionPulseProps {
  analytics: DashboardAnalytics;
  zones: DashboardSummary['zones'];
  period: string;
}

const COLLAPSED_KEY = 'tinyops-pulse-collapsed';

function generateSummary(
  analytics: DashboardAnalytics,
  zones: DashboardSummary['zones'],
  period: string,
): string | null {
  const totalChecks = analytics.overview.totalExecutions;
  const activeZones = zones.filter((z) => z.activated);
  const packCount = activeZones.length;

  if (totalChecks === 0) return null;

  const failureCount = totalChecks - Math.round(totalChecks * analytics.overview.successRate / 100);
  const warningZones = activeZones.filter((z) => z.healthStatus === 'attention');
  const criticalZones = activeZones.filter((z) => z.healthStatus === 'critical');

  const hour = new Date().getHours();
  const opener = hour < 12 ? 'This morning:' : hour < 17 ? 'Today:' : 'Over the last 24h:';

  if (criticalZones.length > 0) {
    const names = criticalZones.map((z) => z.label).join(', ');
    return `${opener} ${totalChecks} checks across ${packCount} packs. ${names} ${criticalZones.length === 1 ? 'has' : 'have'} critical issues (${failureCount} failures).`;
  }

  if (warningZones.length > 0) {
    const firstName = warningZones[0].label;
    const rest = warningZones.length > 1 ? ` and ${warningZones.length - 1} more` : '';
    return `${opener} ${totalChecks} checks across ${packCount} packs. ${firstName}${rest} needs attention (${failureCount} ${failureCount === 1 ? 'issue' : 'issues'}).`;
  }

  if (failureCount === 0) {
    return `All clear. ${totalChecks} checks ran across ${packCount} packs, 0 issues.`;
  }

  return `${opener} ${totalChecks} checks across ${packCount} packs. ${failureCount} ${failureCount === 1 ? 'issue' : 'issues'} caught.`;
}

export function ProtectionPulse({ analytics, zones, period }: ProtectionPulseProps) {
  const [collapsed, setCollapsed] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem(COLLAPSED_KEY) === 'true';
    }
    return false;
  });

  const summary = generateSummary(analytics, zones, period);
  if (!summary) return null;

  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    localStorage.setItem(COLLAPSED_KEY, String(next));
  };

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary">
      <button
        onClick={toggle}
        className="w-full flex items-center justify-between p-4 text-left"
      >
        <div className="flex items-center gap-2">
          <Activity className="h-3.5 w-3.5 text-accent shrink-0" />
          <span className="text-xs font-medium uppercase tracking-wider text-content-tertiary">
            Protection Pulse
          </span>
        </div>
        <ChevronDown className={cn('h-3.5 w-3.5 text-content-tertiary transition-transform', !collapsed && 'rotate-180')} />
      </button>
      {!collapsed && (
        <div className="px-4 pb-4 -mt-1">
          <p className="text-sm text-content-secondary">{summary}</p>
        </div>
      )}
    </div>
  );
}
