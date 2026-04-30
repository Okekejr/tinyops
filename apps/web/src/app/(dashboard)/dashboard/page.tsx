'use client';

import { useState, useEffect, useCallback } from 'react';
import { apiClient } from '@/lib/api-client';
import { formatErrorForUser } from '@/lib/format-error';
import { FullPageError } from '@/components/ui/full-page-error';
import { PageTransition } from '@/components/ui/motion';
import { StaleDataBanner } from '@/components/ui/stale-indicator';
import { DashboardGrid } from '@/components/dashboard/dashboard-grid';
import { ProtectionScore } from '@/components/dashboard/protection-score';
import { ProtectionZone } from '@/components/dashboard/protection-zone';
import { QuickStatsPanel } from '@/components/dashboard/quick-stats-panel';
import { AttentionBanner } from '@/components/dashboard/attention-banner';
import { FirstScanState } from '@/components/dashboard/first-scan-state';
import { RecentActivity } from '@/components/dashboard/recent-activity';
import { TeamActivityFeed } from '@/components/dashboard/team-activity-feed';
import { PendingActionsCard } from '@/components/dashboard/pending-actions-card';
import { UsageBars } from '@/components/dashboard/usage-bars';
import { usePermissions } from '@/hooks/use-permissions';
import { usePoll } from '@/hooks/use-poll';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { SuggestedProtections } from '@/components/dashboard/suggested-protections';
import { EmptyDashboard } from '@/components/dashboard/empty-dashboard';
import { DashboardReveal } from '@/components/dashboard/dashboard-reveal';
import { WelcomeBanner } from '@/components/dashboard/welcome-banner';
import { QuickStartContext } from '@/components/dashboard/quick-start-context';
import type { PackCategory, UsageSummary } from '@tinyops/shared';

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
  const { data, loading, error, refresh, isStale, lastSuccessAt } = usePoll<DashboardSummary>(
    () => apiClient.getDashboardSummary() as Promise<DashboardSummary>,
    60_000,
  );

  const { billingStatus } = useBillingStatus();

  const [ruleNames, setRuleNames] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    apiClient.getRules().then((res) => {
      setRuleNames(new Map(res.data.map((r) => [r.id, r.name])));
    }).catch((e) => { console.error('Failed to load rule names:', e); });
  }, []);

  const handleRefresh = useCallback(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    const handler = () => refresh();
    window.addEventListener('dashboard-refresh', handler);
    return () => window.removeEventListener('dashboard-refresh', handler);
  }, [refresh]);

  if (error && !data) {
    return (
      <PageTransition>
        <FullPageError
          title="Unable to load dashboard"
          detail={formatErrorForUser(error)}
          onRetry={() => refresh()}
        />
      </PageTransition>
    );
  }

  const isEmpty = !loading && data && data.activePacks === 0;

  if (isEmpty) {
    return (
      <DashboardReveal>
        <PageTransition>
          <WelcomeBanner variant="empty" />
          <EmptyDashboard />
        </PageTransition>
      </DashboardReveal>
    );
  }

  const zones = data?.zones ?? [];
  const isFirstScan =
    (data?.activePacks ?? 0) > 0 && zones.every((z) => z.lastActivity === null);

  const showUsageWarning = billingStatus?.usage && (
    (billingStatus.usage.rules.limit > 0 &&
      billingStatus.usage.rules.used / billingStatus.usage.rules.limit > 0.8) ||
    (billingStatus.usage.executionsPerDay.limit > 0 &&
      billingStatus.usage.executionsPerDay.used / billingStatus.usage.executionsPerDay.limit > 0.8) ||
    (billingStatus.usage.integrations.limit > 0 &&
      billingStatus.usage.integrations.used / billingStatus.usage.integrations.limit > 0.8)
  );

  return (
    <DashboardReveal>
      <PageTransition>
        <WelcomeBanner variant="grid" />

        <StaleDataBanner
          visible={isStale}
          onRetry={refresh}
          context="Dashboard metrics"
          lastSuccessAt={lastSuccessAt}
        />

        <DashboardGrid>
          <AttentionBanner zones={zones} />
          <QuickStartContext activePacks={data?.activePacks ?? 0} />

          {/* Row 1: Score + Quick Stats */}
          <div className="col-span-full xl:col-span-8">
            <ProtectionScore
              score={data?.protectionScore ?? 0}
              zones={zones}
              totalPacks={data?.totalPacks ?? 0}
              activePacks={data?.activePacks ?? 0}
              loading={loading}
              lastSuccessAt={lastSuccessAt}
            />
          </div>
          <div className="col-span-full md:col-span-4 xl:col-span-4">
            <QuickStatsPanel
              zones={zones}
              activePacks={data?.activePacks ?? 0}
              totalPacks={data?.totalPacks ?? 0}
              loading={loading}
            />
          </div>

          {/* Row 2: Protection Zones (or first-scan state) */}
          {isFirstScan ? (
            <div className="col-span-full">
              <FirstScanState zones={zones} onRetry={handleRefresh} />
            </div>
          ) : (
            zones.map((zone) => (
              <div
                key={zone.packId}
                className="col-span-full md:col-span-4"
              >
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
              </div>
            ))
          )}

          {/* Row 3: Activity + Pending Actions */}
          <div className="col-span-full xl:col-span-8">
            <TeamActivityFeed canManageMembers={canManageMembers} />
          </div>
          <div className="col-span-full md:col-span-4 xl:col-span-4">
            <PendingActionsCard />
          </div>

          {/* Row 4: Recent Activity */}
          <div className="col-span-full">
            <RecentActivity ruleNames={ruleNames} />
          </div>

          {/* Row 5: Suggestions (conditional) */}
          {data && data.suggestedPacks.length > 0 && (
            <div className="col-span-full">
              <SuggestedProtections suggestions={data.suggestedPacks} />
            </div>
          )}

          {/* Row 6: Usage Warning (conditional) */}
          {showUsageWarning && billingStatus?.usage && (
            <div className="col-span-full">
              <UsageBars
                usage={{
                  plan: billingStatus.usage.plan as UsageSummary['plan'],
                  rules: billingStatus.usage.rules,
                  executionsToday: billingStatus.usage.executionsPerDay,
                  integrations: billingStatus.usage.integrations,
                }}
              />
            </div>
          )}
        </DashboardGrid>
      </PageTransition>
    </DashboardReveal>
  );
}
