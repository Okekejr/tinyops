'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { AlertTriangle, RefreshCw, BarChart3 } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { formatErrorForUser } from '@/lib/format-error';
import { PageTransition, StaggerList, StaggerItem } from '@/components/ui/motion';
import { Button } from '@/components/ui/button';
import { ProtectionScore } from '@/components/dashboard/protection-score';
import { ProtectionZone } from '@/components/dashboard/protection-zone';
import { RecentActivity } from '@/components/dashboard/recent-activity';
import { TeamActivityFeed } from '@/components/dashboard/team-activity-feed';
import { usePermissions } from '@/hooks/use-permissions';
import { SuggestedProtections } from '@/components/dashboard/suggested-protections';
import { EmptyDashboard } from '@/components/dashboard/empty-dashboard';
import { cn } from '@/lib/utils';
import type { PackCategory } from '@tinyops/shared';

interface DashboardSummary {
  protectionScore: number;
  zones: {
    category: PackCategory;
    label: string;
    packId: string;
    activated: boolean;
    ruleCount: number;
    healthStatus: 'healthy' | 'attention' | 'critical' | 'inactive';
    lastActivity: string | null;
    recentEvent: string | null;
  }[];
  activePacks: number;
  totalPacks: number;
  suggestedPacks: {
    packId: string;
    reason: string;
  }[];
}

export default function DashboardPage() {
  const { canManageMembers } = usePermissions();
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const fetchingRef = useRef(false);

  const fetchData = useCallback((showLoading = false) => {
    if (fetchingRef.current) return;
    fetchingRef.current = true;
    if (showLoading) setLoading(true);
    setRefreshing(true);
    setError(null);

    apiClient
      .getDashboardSummary()
      .then((res) => {
        setData(res as DashboardSummary);
        setError(null);
      })
      .catch((e) => {
        setError(formatErrorForUser(e));
      })
      .finally(() => {
        setLoading(false);
        setRefreshing(false);
        fetchingRef.current = false;
      });
  }, []);

  useEffect(() => {
    fetchData(true);
  }, [fetchData]);

  useEffect(() => {
    const interval = setInterval(() => fetchData(false), 60_000);
    return () => clearInterval(interval);
  }, [fetchData]);

  if (error && !data) {
    return (
      <PageTransition>
        <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-danger/10">
            <AlertTriangle className="h-6 w-6 text-danger" />
          </div>
          <p className="text-sm text-content-secondary">{error}</p>
          <Button variant="secondary" size="sm" onClick={() => fetchData(true)}>
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </Button>
        </div>
      </PageTransition>
    );
  }

  const isEmpty = !loading && data && data.activePacks === 0;

  if (isEmpty) {
    return (
      <PageTransition>
        <EmptyDashboard />
      </PageTransition>
    );
  }

  return (
    <PageTransition>
      <div className="flex items-center justify-between mb-8">
        <div>
          <h2 className="text-xl font-semibold text-content-primary tracking-tight">Dashboard</h2>
          <p className="text-sm text-content-tertiary mt-1">Your protection status at a glance</p>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/dashboard/analytics">
            <Button variant="ghost" size="sm">
              <BarChart3 className="h-3.5 w-3.5" />
              Analytics
            </Button>
          </Link>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => fetchData(false)}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
            Refresh
          </Button>
        </div>
      </div>

      <ProtectionScore
        score={data?.protectionScore ?? 0}
        zones={data?.zones ?? []}
        totalPacks={data?.totalPacks ?? 0}
        activePacks={data?.activePacks ?? 0}
        loading={loading}
      />

      <div className="mb-8">
        <h3 className="text-sm font-medium text-content-primary mb-3">Protection Zones</h3>
        <StaggerList className="grid grid-cols-1 gap-3">
          {(data?.zones ?? []).map((zone) => (
            <StaggerItem key={zone.packId}>
              <ProtectionZone
                packId={zone.packId}
                label={zone.label}
                activated={zone.activated}
                ruleCount={zone.ruleCount}
                healthStatus={zone.healthStatus}
                lastActivity={zone.lastActivity}
                recentEvent={zone.recentEvent}
                loading={loading}
              />
            </StaggerItem>
          ))}
        </StaggerList>
      </div>

      <div className="mb-8">
        <TeamActivityFeed canManageMembers={canManageMembers} />
      </div>

      <div className="mb-8">
        <RecentActivity />
      </div>

      {data && data.suggestedPacks.length > 0 && (
        <div className="mb-8">
          <SuggestedProtections suggestions={data.suggestedPacks} />
        </div>
      )}
    </PageTransition>
  );
}
