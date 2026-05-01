'use client';

import Link from 'next/link';
import { Check, AlertTriangle, AlertCircle, Minus, Settings, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Skeleton } from '@/components/ui/skeleton';
import { ContextualInfo } from '@/components/dashboard/contextual-tooltips';
import { MiniSparkline } from '@/components/ui/mini-sparkline';
import { TrendDelta } from '@/components/ui/trend-delta';
import { StatusPulse } from '@/components/ui/status-pulse';
import { cn } from '@/lib/utils';
import { formatRelativeTime } from '@/lib/format-relative-time';

interface ProtectionZoneProps {
  packId: string;
  label: string;
  activated: boolean;
  ruleCount: number;
  healthStatus: 'healthy' | 'attention' | 'critical' | 'inactive';
  lastActivity: string | null;
  recentEvent: string | null;
  loading?: boolean;
  trendData?: number[];
  currentMetric?: number | null;
  previousMetric?: number | null;
  checksToday?: number;
  issuesCaught?: number;
}

const healthConfig: Record<string, { icon: typeof Check; color: string; bg: string; text: string; borderColor: string; glow: string; pulseStatus: 'active' | 'warning' | 'critical' | 'inactive' }> = {
  healthy: { icon: Check, color: 'text-success', bg: 'bg-success/10', text: 'Healthy', borderColor: 'border-success/20', glow: 'hover:shadow-[var(--glow-healthy)]', pulseStatus: 'active' },
  attention: { icon: AlertTriangle, color: 'text-warning', bg: 'bg-warning/10', text: 'Attention', borderColor: 'border-warning/20', glow: 'hover:shadow-[var(--glow-attention)]', pulseStatus: 'warning' },
  critical: { icon: AlertCircle, color: 'text-danger', bg: 'bg-danger/10', text: 'Critical', borderColor: 'border-danger/20', glow: 'hover:shadow-[var(--glow-critical)]', pulseStatus: 'critical' },
  inactive: { icon: Minus, color: 'text-content-tertiary', bg: 'bg-surface-tertiary', text: 'Inactive', borderColor: 'border-edge', glow: '', pulseStatus: 'inactive' },
};

const packRoutes: Record<string, { dashboard: string; settings: string }> = {
  'pr-health': { dashboard: '/dashboard/pr-health', settings: '/dashboard/pr-health/settings' },
  'cost-guard': { dashboard: '/dashboard/cost-guard', settings: '/dashboard/cost-guard/settings' },
  'deploy-safety': { dashboard: '/dashboard/deploy-safety', settings: '/dashboard/deploy-safety/settings' },
};

const STALE_THRESHOLD = 72 * 60 * 60 * 1000;

function isStaleActivity(lastActivity: string | null): boolean {
  if (!lastActivity) return false;
  return Date.now() - new Date(lastActivity).getTime() > STALE_THRESHOLD;
}

export function ProtectionZone({
  packId,
  label,
  activated,
  ruleCount,
  healthStatus,
  lastActivity,
  recentEvent,
  loading,
  trendData,
  currentMetric,
  previousMetric,
  checksToday,
  issuesCaught,
}: ProtectionZoneProps) {
  if (loading) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5">
        <div className="flex items-center justify-between mb-3">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-5 w-20" />
        </div>
        <Skeleton className="h-4 w-48 mb-2" />
        <Skeleton className="h-6 w-20" />
      </div>
    );
  }

  const config = healthConfig[healthStatus] ?? healthConfig.inactive;
  const StatusIcon = config.icon;
  const routes = packRoutes[packId];
  const stale = isStaleActivity(lastActivity);
  const isAttention = healthStatus === 'attention' || healthStatus === 'critical';

  if (!activated) {
    return (
      <div className="rounded-xl border border-edge border-dashed bg-surface-secondary/50 p-5">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-content-tertiary">{label}</p>
            <p className="text-xs text-content-tertiary mt-0.5">Not activated</p>
          </div>
          <Link href="/onboarding">
            <Button size="sm" variant="secondary">
              Activate
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <Link
      href={routes?.dashboard ?? `/dashboard/${packId}`}
      className="block"
      {...(isAttention ? { 'data-zone-attention': '' } : {})}
    >
      <div
        className={cn(
          'rounded-xl border bg-surface-secondary p-5 transition-all',
          config.borderColor,
          config.glow,
        )}
      >
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <StatusPulse status={config.pulseStatus} />
            <p className="text-sm font-medium text-content-primary">{label}</p>
            {stale && (
              <span className="h-2 w-2 rounded-full bg-warning" title="No activity in 3+ days" />
            )}
          </div>
          <div className={cn('flex items-center gap-1.5 text-xs font-medium', config.color)}>
            <div className={cn('flex h-5 w-5 items-center justify-center rounded-full', config.bg)}>
              <StatusIcon className="h-3 w-3" />
            </div>
            {config.text}
            {currentMetric != null && previousMetric != null && (
              <TrendDelta current={currentMetric} previous={previousMetric} size="sm" />
            )}
          </div>
        </div>

        {/* Trend sparkline */}
        {trendData && trendData.length > 1 && (
          <div className="mb-3">
            <MiniSparkline data={trendData} />
          </div>
        )}

        <div className="flex items-center gap-3 text-xs text-content-tertiary mb-2">
          <span>{ruleCount} {ruleCount === 1 ? 'rule' : 'rules'} active</span>
          {checksToday != null && checksToday > 0 && (
            <>
              <span className="text-edge">&middot;</span>
              <span>{checksToday} checks today</span>
            </>
          )}
          {issuesCaught != null && issuesCaught > 0 && (
            <>
              <span className="text-edge">&middot;</span>
              <span className="text-warning">{issuesCaught} failed {issuesCaught === 1 ? 'check' : 'checks'}</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-3 text-xs text-content-tertiary">
          {lastActivity && (
            <span>Last check: {formatRelativeTime(lastActivity)}</span>
          )}
          {recentEvent && (
            <>
              <span className="text-edge">&middot;</span>
              <span className="truncate">{recentEvent}</span>
            </>
          )}
        </div>

        {routes && (
          <div className="flex items-center gap-2 mt-3">
            <span
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}
              className="inline-flex"
            >
              <Link href={routes.settings}>
                <IconButton
                  icon={<Settings className="h-3.5 w-3.5" />}
                  label={`${label} settings`}
                  variant="ghost"
                />
              </Link>
            </span>
          </div>
        )}
      </div>
    </Link>
  );
}
