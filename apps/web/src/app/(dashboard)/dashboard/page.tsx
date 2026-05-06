'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { useRepoContext } from '@/contexts/repo-context';
import { ScopeBadge } from '@/components/dashboard/scope-badge';
import { ShieldCheck } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { formatErrorForUser } from '@/lib/format-error';
import { FullPageError } from '@/components/ui/full-page-error';
import { PageTransition } from '@/components/ui/motion';
import { StaleDataBanner } from '@/components/ui/stale-indicator';
import { WidgetErrorBoundary } from '@/components/ui/widget-error-boundary';
import { DashboardGrid } from '@/components/dashboard/dashboard-grid';
import { ProtectionScore } from '@/components/dashboard/protection-score';
import { ProtectionZone } from '@/components/dashboard/protection-zone';
import { QuickStatsPanel } from '@/components/dashboard/quick-stats-panel';
import { AttentionBanner } from '@/components/dashboard/attention-banner';
import { RecentActivity } from '@/components/dashboard/recent-activity';
import { TeamActivityFeed } from '@/components/dashboard/team-activity-feed';
import { PendingActionsCard } from '@/components/dashboard/pending-actions-card';
import { UsageBars } from '@/components/dashboard/usage-bars';
import { PeriodToggle, type Period } from '@/components/dashboard/period-toggle';
import { ProtectionHeartbeat } from '@/components/dashboard/protection-heartbeat';
import { usePermissions } from '@/hooks/use-permissions';
import { usePoll } from '@/hooks/use-poll';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { SuggestedProtections } from '@/components/dashboard/suggested-protections';
import { EmptyDashboard } from '@/components/dashboard/empty-dashboard';
import { DashboardReveal } from '@/components/dashboard/dashboard-reveal';
import { EvaluationHealthWidget } from '@/components/dashboard/evaluation-health-widget';
import { WebhookHealthWidget } from '@/components/dashboard/webhook-health-widget';
import { WelcomeBanner } from '@/components/dashboard/welcome-banner';
import { QuickStartContext } from '@/components/dashboard/quick-start-context';
import { ProtectionPulse } from '@/components/dashboard/protection-pulse';
import { ProtectionReport } from '@/components/dashboard/protection-report';
import { FeedbackLink } from '@/components/dashboard/feedback-link';
import { AnnouncementBanner } from '@/components/dashboard/announcement-banner';
import { OpsHealthStrip } from '@/components/dashboard/ops-health-strip';
import { SystemDegradationBanner } from '@/components/dashboard/system-degradation-banner';
import { CriticalAlertCard } from '@/components/dashboard/critical-alert-card';
import { SystemHealthPanel } from '@/components/dashboard/system-health-panel';
import { useSignalPriority } from '@/hooks/use-signal-priority';
import type { PackCategory, UsageSummary, DashboardSummary, DashboardAnalytics, HeartbeatResponse } from '@tinyops/shared';

const STORAGE_KEY = 'tinyops-period';

function getInitialPeriod(searchParams: URLSearchParams): Period {
  const url = searchParams.get('period');
  if (url === '24h' || url === '7d' || url === '30d') return url;
  if (typeof window !== 'undefined') {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === '24h' || stored === '7d' || stored === '30d') return stored;
  }
  return '7d';
}

interface DashboardData {
  summary: DashboardSummary;
  analytics: DashboardAnalytics;
  heartbeat: HeartbeatResponse;
}

export default function DashboardPage() {
  const { canManageMembers } = usePermissions();
  const searchParams = useSearchParams();
  const router = useRouter();

  const { activeRepo } = useRepoContext();
  const [period, setPeriodState] = useState<Period>(() => getInitialPeriod(searchParams));
  const [updating, setUpdating] = useState(false);

  const setPeriod = useCallback((p: Period) => {
    setPeriodState(p);
    localStorage.setItem(STORAGE_KEY, p);
    const params = new URLSearchParams(window.location.search);
    params.set('period', p);
    router.replace(`?${params}`, { scroll: false });
  }, [router]);

  const {
    criticalAlerts,
    overflowCount,
    showCriticalAlertCard,
    showDegradationBanner,
    overall,
    services,
    dismissAlert,
  } = useSignalPriority();
  const [healthPanelOpen, setHealthPanelOpen] = useState(false);

  const repoArg = activeRepo ?? undefined;

  const { data, loading, error, refresh, isStale, lastSuccessAt } = usePoll<DashboardData>(
    async () => {
      const [summary, analytics, heartbeat] = await Promise.all([
        apiClient.getDashboardSummary(repoArg),
        apiClient.getDashboardAnalytics(period, repoArg),
        apiClient.getHeartbeat(50, repoArg),
      ]);
      return { summary, analytics, heartbeat };
    },
    60_000,
  );

  const refreshTimerRef = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(() => {
      setUpdating(true);
      refresh().finally(() => setUpdating(false));
    }, 300);
    return () => clearTimeout(refreshTimerRef.current);
  }, [period, activeRepo, refresh]);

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
    window.addEventListener('tinyops:integrations-changed', handler);
    return () => {
      window.removeEventListener('dashboard-refresh', handler);
      window.removeEventListener('tinyops:integrations-changed', handler);
    };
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

  const summary = data?.summary;
  const analytics = data?.analytics;
  const heartbeat = data?.heartbeat;
  const isEmpty = !loading && summary && summary.activePacks === 0;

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

  const zones = summary?.zones ?? [];
  const activatedZones = zones.filter((z) => z.activated);
  const totalExecs = analytics?.overview.totalExecutions ?? 0;
  const totalFailures = totalExecs - Math.round(totalExecs * (analytics?.overview.successRate ?? 0) / 100);

  const showUsageWarning = billingStatus?.usage && (
    (billingStatus.usage.rules.limit > 0 &&
      billingStatus.usage.rules.used / billingStatus.usage.rules.limit > 0.8) ||
    (billingStatus.usage.executionsPerDay.limit > 0 &&
      billingStatus.usage.executionsPerDay.used / billingStatus.usage.executionsPerDay.limit > 0.8) ||
    (billingStatus.usage.integrations.limit > 0 &&
      billingStatus.usage.integrations.used / billingStatus.usage.integrations.limit > 0.8)
  );

  const allHealthy = zones.every((z) => z.healthStatus === 'healthy' || z.healthStatus === 'inactive');
  const showAllQuiet = allHealthy && totalExecs > 0 && totalFailures === 0;

  return (
    <DashboardReveal>
      <PageTransition>
        {/* Sticky header with period toggle */}
        <div className="flex items-center justify-between sticky top-0 z-10 bg-surface-base/80 backdrop-blur-sm py-2 -mx-1 px-1 mb-2">
          <WelcomeBanner variant="grid" />
          <div className="flex items-center gap-2">
            <PeriodToggle value={period} onChange={setPeriod} controlsId="dashboard-content" />
            {summary && analytics && (
              <ProtectionReport summary={summary} analytics={analytics} />
            )}
          </div>
        </div>

        <AnnouncementBanner />
        <ScopeBadge />

        <StaleDataBanner
          visible={isStale}
          onRetry={refresh}
          context="Dashboard metrics"
          lastSuccessAt={lastSuccessAt}
        />

        <div id="dashboard-content" className={updating ? 'opacity-70 transition-opacity duration-150' : 'transition-opacity duration-150'}>
          <DashboardGrid>
            <AttentionBanner zones={zones} />
            <QuickStartContext activePacks={summary?.activePacks ?? 0} />

            {showDegradationBanner && (
              <div className="col-span-full">
                <SystemDegradationBanner
                  overall={overall}
                  primaryMessage={
                    services.find(s => s.status === 'critical')
                      ? `${services.find(s => s.status === 'critical')!.name} reliability is critically low`
                      : 'System health is below normal'
                  }
                  ctaLabel={
                    services.find(s => s.status !== 'healthy')
                      ? `View ${services.find(s => s.status !== 'healthy')!.name.toLowerCase()} health`
                      : 'Open health panel'
                  }
                  onAction={() => setHealthPanelOpen(true)}
                />
              </div>
            )}

            {showCriticalAlertCard && (
              <div className="col-span-full space-y-3">
                {criticalAlerts.map(alert => (
                  <CriticalAlertCard key={alert.id} alert={alert} onDismiss={dismissAlert} />
                ))}
                {overflowCount > 0 && (
                  <button
                    onClick={() => setHealthPanelOpen(true)}
                    className="text-xs text-accent hover:text-accent-hover transition-colors"
                  >
                    and {overflowCount} more — view all
                  </button>
                )}
              </div>
            )}

            <OpsHealthStrip />

            {/* Heartbeat strip */}
            <div className="col-span-full hidden md:block">
              <WidgetErrorBoundary>
                <div className="h-12 relative overflow-hidden rounded-lg border border-edge/50 bg-surface-secondary/50">
                  <ProtectionHeartbeat events={heartbeat?.events ?? []} loading={loading} />
                </div>
              </WidgetErrorBoundary>
            </div>

            {/* Row 1: Score + Quick Stats */}
            <div className="col-span-full xl:col-span-8">
              <WidgetErrorBoundary>
                <ProtectionScore
                  score={summary?.protectionScore ?? 0}
                  scoreFactors={summary?.scoreFactors ?? []}
                  improvements={summary?.improvements ?? []}
                  scoreMeta={summary?.scoreMeta ?? { totalEvaluations: 0, isWarmingUp: true, scoreLabel: 'Getting Started' }}
                  zones={zones}
                  totalPacks={summary?.totalPacks ?? 0}
                  activePacks={summary?.activePacks ?? 0}
                  loading={loading}
                  lastSuccessAt={lastSuccessAt}
                />
              </WidgetErrorBoundary>
            </div>
            <div className="col-span-full md:col-span-4 xl:col-span-4">
              <WidgetErrorBoundary>
                <QuickStatsPanel
                  zones={zones}
                  activePacks={summary?.activePacks ?? 0}
                  totalPacks={summary?.totalPacks ?? 0}
                  loading={loading}
                  analytics={analytics}
                />
              </WidgetErrorBoundary>
            </div>

            {/* Row 2: Protection Zones */}
            {zones.map((zone) => (
              <div
                key={zone.packId}
                className="col-span-full md:col-span-4"
              >
                <WidgetErrorBoundary>
                  <ProtectionZone
                    packId={zone.packId}
                    label={zone.label}
                    activated={zone.activated}
                    ruleCount={zone.ruleCount}
                    healthStatus={zone.healthStatus}
                    lastActivity={zone.lastActivity}
                    recentEvent={zone.recentEvent}
                    loading={loading}
                    trendData={zone.trend?.trendData}
                    currentMetric={zone.trend?.currentMetric}
                    previousMetric={zone.trend?.previousMetric}
                    checksToday={zone.trend?.checksToday}
                    issuesCaught={zone.trend?.issuesCaught}
                  />
                </WidgetErrorBoundary>
              </div>
            ))}

            {/* Evaluation Health (conditional — only shows during incidents) */}
            {summary && summary.evalFailureCount > 0 && (
              <EvaluationHealthWidget
                evalHealth={summary.evalHealth}
                evalFailures={summary.evalFailureCount}
                evalTotal={summary.evalTotal}
                loading={loading}
              />
            )}

            {/* Webhook Health */}
            <div className="col-span-full">
              <WidgetErrorBoundary>
                <WebhookHealthWidget />
              </WidgetErrorBoundary>
            </div>

            {/* Protection Pulse */}
            {analytics && zones.length > 0 && (
              <div className="col-span-full">
                <WidgetErrorBoundary>
                  <ProtectionPulse analytics={analytics} zones={zones} period={period} />
                </WidgetErrorBoundary>
              </div>
            )}

            {/* All quiet banner */}
            {showAllQuiet && (
              <div className="col-span-full rounded-xl border border-success/20 bg-success/5 p-4 text-center">
                <ShieldCheck className="h-5 w-5 text-success mx-auto mb-2" />
                <p className="text-sm text-content-secondary">
                  All quiet. {totalExecs} checks ran in the last {period}, 0 issues.
                  Your codebase is well-protected.
                </p>
              </div>
            )}

            {/* Row 3: Activity + Pending Actions */}
            <div className="col-span-full xl:col-span-8">
              <WidgetErrorBoundary>
                <TeamActivityFeed canManageMembers={canManageMembers} />
              </WidgetErrorBoundary>
            </div>
            <div className="col-span-full md:col-span-4 xl:col-span-4">
              <WidgetErrorBoundary>
                <PendingActionsCard />
              </WidgetErrorBoundary>
            </div>

            {/* Row 4: Recent Activity */}
            <div className="col-span-full">
              <WidgetErrorBoundary>
                <RecentActivity ruleNames={ruleNames} />
              </WidgetErrorBoundary>
            </div>

            {/* Row 5: Suggestions (conditional) */}
            {summary && summary.suggestedPacks.length > 0 && (
              <div className="col-span-full">
                <SuggestedProtections suggestions={summary.suggestedPacks} />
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
          <FeedbackLink context="Dashboard" />
        </div>
      </PageTransition>
      <SystemHealthPanel open={healthPanelOpen} onClose={() => setHealthPanelOpen(false)} />
    </DashboardReveal>
  );
}
