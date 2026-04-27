'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import { Check, AlertTriangle, AlertCircle, Minus, Settings, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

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

const healthConfig: Record<string, { icon: typeof Check; color: string; bg: string; text: string }> = {
  healthy: { icon: Check, color: 'text-success', bg: 'bg-success/10', text: 'Healthy' },
  attention: { icon: AlertTriangle, color: 'text-warning', bg: 'bg-warning/10', text: 'Attention' },
  critical: { icon: AlertCircle, color: 'text-danger', bg: 'bg-danger/10', text: 'Critical' },
  inactive: { icon: Minus, color: 'text-content-tertiary', bg: 'bg-surface-tertiary', text: 'Inactive' },
};

const packRoutes: Record<string, { dashboard: string; settings: string }> = {
  'pr-health': { dashboard: '/dashboard/pr-health', settings: '/dashboard/pr-health/settings' },
  'cost-guard': { dashboard: '/dashboard/cost-guard', settings: '/dashboard/cost-guard/settings' },
  'deploy-safety': { dashboard: '/dashboard/deploy-safety', settings: '/dashboard/deploy-safety/settings' },
};

function formatRelativeTime(isoString: string): string {
  const diff = Date.now() - new Date(isoString).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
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
    <div
      className={cn(
        'rounded-xl border bg-surface-secondary p-5 transition-colors',
        healthStatus === 'healthy' && 'border-success/20',
        healthStatus === 'attention' && 'border-warning/20',
        healthStatus === 'critical' && 'border-danger/20',
        healthStatus === 'inactive' && 'border-edge',
      )}
    >
      <div className="flex items-center justify-between mb-3">
        <p className="text-sm font-medium text-content-primary">{label}</p>
        <div className={cn('flex items-center gap-1.5 text-xs font-medium', config.color)}>
          <div className={cn('flex h-5 w-5 items-center justify-center rounded-full', config.bg)}>
            <StatusIcon className="h-3 w-3" />
          </div>
          {config.text}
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
        <p className="text-xs text-content-secondary mb-3 truncate">
          Recent: {recentEvent}
        </p>
      )}

      <div className="flex items-center gap-2">
        {routes && (
          <>
            <Link href={routes.dashboard}>
              <Button size="sm" variant="ghost">
                Manage
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
            <Link href={routes.settings}>
              <Button size="sm" variant="ghost">
                <Settings className="h-3.5 w-3.5" />
              </Button>
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
