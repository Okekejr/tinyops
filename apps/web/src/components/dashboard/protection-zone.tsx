'use client';

import Link from 'next/link';
import { Check, AlertTriangle, AlertCircle, Minus, Settings, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip } from '@/components/ui/tooltip';
import { ContextualInfo } from '@/components/dashboard/contextual-tooltips';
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
}

const healthConfig: Record<string, { icon: typeof Check; color: string; bg: string; text: string; border: string; glow: string }> = {
  healthy: { icon: Check, color: 'text-success', bg: 'bg-success/10', text: 'Healthy', border: 'border-l-success', glow: 'hover:shadow-[var(--glow-healthy)]' },
  attention: { icon: AlertTriangle, color: 'text-warning', bg: 'bg-warning/10', text: 'Attention', border: 'border-l-warning', glow: 'hover:shadow-[var(--glow-attention)]' },
  critical: { icon: AlertCircle, color: 'text-danger', bg: 'bg-danger/10', text: 'Critical', border: 'border-l-danger', glow: 'hover:shadow-[var(--glow-critical)]' },
  inactive: { icon: Minus, color: 'text-content-tertiary', bg: 'bg-surface-tertiary', text: 'Inactive', border: 'border-l-edge', glow: '' },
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
}: ProtectionZoneProps) {
  if (loading) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5">
        <div className="flex items-center justify-between mb-3">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-5 w-20" />
        </div>
        <Skeleton className="h-4 w-48" />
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
          'rounded-xl border border-l-[3px] bg-surface-secondary p-5 transition-all',
          config.border,
          config.glow,
          healthStatus === 'healthy' && 'border-success/20',
          healthStatus === 'attention' && 'border-warning/20',
          healthStatus === 'critical' && 'border-danger/20',
        )}
      >
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <p className="text-sm font-medium text-content-primary">{label}</p>
            {stale && (
              <Tooltip
                content="No activity in 3+ days — verify integration is connected"
                side="top"
              >
                <Link
                  href="/integrations"
                  onClick={(e) => e.stopPropagation()}
                  className="flex"
                >
                  <div className="h-2 w-2 rounded-full bg-warning" />
                </Link>
              </Tooltip>
            )}
          </div>
          <div className={cn('flex items-center gap-1.5 text-xs font-medium', config.color)}>
            <div className={cn('flex h-5 w-5 items-center justify-center rounded-full', config.bg)}>
              <StatusIcon className="h-3 w-3" />
            </div>
            {config.text}
            <span onClick={(e) => e.preventDefault()}>
              <ContextualInfo
                tooltipKey="zone_status"
                content="Healthy = no failures in 24h. Attention = some failures. Critical = 10+ failures."
              />
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs text-content-tertiary mb-3">
          <span>{ruleCount} {ruleCount === 1 ? 'rule' : 'rules'} active</span>
          {lastActivity && (
            <>
              <span className="text-edge">&middot;</span>
              <span>Last check: {formatRelativeTime(lastActivity)}</span>
            </>
          )}
        </div>

        {recentEvent && (
          <p className="text-xs text-content-secondary truncate">
            Recent: {recentEvent}
          </p>
        )}

        {routes && (
          <div className="flex items-center gap-2 mt-3">
            <span
              onClick={(e) => e.stopPropagation()}
              className="inline-flex"
            >
              <Link href={routes.settings}>
                <Button size="sm" variant="ghost">
                  <Settings className="h-3.5 w-3.5" />
                </Button>
              </Link>
            </span>
          </div>
        )}
      </div>
    </Link>
  );
}
