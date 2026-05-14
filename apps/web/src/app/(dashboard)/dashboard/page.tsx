'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { useRepoContext } from '@/contexts/repo-context';
import { ScopeBadge } from '@/components/dashboard/scope-badge';
import { ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';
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
import { useUpgrade } from '@/hooks/use-upgrade';
import { SuggestedProtections } from '@/components/dashboard/suggested-protections';
import { EmptyDashboard } from '@/components/dashboard/empty-dashboard';
import { DashboardReveal } from '@/components/dashboard/dashboard-reveal';
import { EvaluationHealthWidget } from '@/components/dashboard/evaluation-health-widget';
import { WebhookHealthWidget } from '@/components/dashboard/webhook-health-widget';
import { BillingHealthCard } from '@/components/dashboard/billing-health-card';
import { WelcomeBanner } from '@/components/dashboard/welcome-banner';
import { PostSignupUpgradeCard } from '@/components/billing/post-signup-upgrade-card';
import { QuickStartContext } from '@/components/dashboard/quick-start-context';
import { ProtectionPulse } from '@/components/dashboard/protection-pulse';
import { ProtectionReport } from '@/components/dashboard/protection-report';
import { FeedbackLink } from '@/components/dashboard/feedback-link';
import { AnnouncementBanner } from '@/components/dashboard/announcement-banner';
import { IntegrationHealthWidget } from '@/components/dashboard/integration-health-widget';
import { OpsHealthStrip } from '@/components/dashboard/ops-health-strip';
import { SystemDegradationBanner } from '@/components/dashboard/system-degradation-banner';
import { CriticalAlertCard } from '@/components/dashboard/critical-alert-card';
import { SystemHealthPanel } from '@/components/dashboard/system-health-panel';
import { useSignalPriority } from '@/hooks/use-signal-priority';
import { safeLocalStorage, safeSessionStorage } from '@/lib/safe-storage';
import type { PackCategory, UsageSummary, DashboardSummary, DashboardAnalytics } from '@tinyops/shared';

const STORAGE_KEY = 'tinyops-period';

function getInitialPeriod(searchParams: URLSearchParams): Period {
  const url = searchParams.get('period');
  if (url === '24h' || url === '7d' || url === '30d') return url;
  if (typeof window !== 'undefined') {
    const stored = safeLocalStorage.getItem(STORAGE_KEY);
    if (stored === '24h' || stored === '7d' || stored === '30d') return stored;
  }
  return '7d';
}

export default function DashboardPage() {
  const { canManageMembers } = usePermissions();
  const searchParams = useSearchParams();
  const router = useRouter();

  const { activeRepo } = useRepoContext();
  const [period, setPeriodState] = useState<Period>(() => getInitialPeriod(searchParams));
  const [userRefreshing, setUserRefreshing] = useState<'period' | 'repo' | 'manual' | null>(null);

  const setPeriod = useCallback((p: Period) => {
    setPeriodState(p);
    safeLocalStorage.setItem(STORAGE_KEY, p);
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

  const summaryFn = useCallback(
    () => apiClient.getDashboardSummary(repoArg),
    [repoArg],
  );
  const analyticsFn = useCallback(
    () => apiClient.getDashboardAnalytics(period, repoArg),
    [period, repoArg],
  );
  const heartbeatFn = useCallback(
    () => apiClient.getHeartbeat(50, repoArg),
    [repoArg],
  );

  const {
    data: summary,
    loading: summaryLoading,
    error: summaryError,
    refresh: refreshSummary,
    isStale: summaryStale,
    lastSuccessAt: summaryLastSuccess,
  } = usePoll(summaryFn, 60_000);

  const {
    data: analytics,
    loading: analyticsLoading,
    error: analyticsError,
    refresh: refreshAnalytics,
    isStale: analyticsStale,
    lastSuccessAt: analyticsLastSuccess,
  } = usePoll(analyticsFn, 60_000);

  const {
    data: heartbeat,
    loading: heartbeatLoading,
    refresh: refreshHeartbeat,
  } = usePoll(heartbeatFn, 60_000);

  const loading = summaryLoading || analyticsLoading || heartbeatLoading;
  const error = summaryError || analyticsError;
  const isStale = summaryStale || analyticsStale;
  const lastSuccessAt: Date | null = (() => {
    const times = [summaryLastSuccess, analyticsLastSuccess].filter(Boolean) as Date[];
    if (times.length === 0) return null;
    return new Date(Math.min(...times.map(d => d.getTime())));
  })();

  const refresh = useCallback(() => {
    refreshSummary();
    refreshAnalytics();
    refreshHeartbeat();
  }, [refreshSummary, refreshAnalytics, refreshHeartbeat]);

  const prevPeriodRef = useRef(period);
  const prevRepoRef = useRef(activeRepo);

  useEffect(() => {
    if (prevPeriodRef.current === period) return;
    prevPeriodRef.current = period;
    setUserRefreshing('period');
    refreshAnalytics();
  }, [period]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (prevRepoRef.current === activeRepo) return;
    prevRepoRef.current = activeRepo;
    setUserRefreshing('repo');
    refresh();
  }, [activeRepo]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (userRefreshing === 'period' && !analyticsLoading) setUserRefreshing(null);
    if (userRefreshing === 'repo' && !summaryLoading && !analyticsLoading) setUserRefreshing(null);
    if (userRefreshing === 'manual' && !summaryLoading) setUserRefreshing(null);
  }, [summaryLoading, analyticsLoading, userRefreshing]);

  const lastGoodSummaryRef = useRef<DashboardSummary | null>(null);

  useEffect(() => {
    if (!lastGoodSummaryRef.current) {
      const stored = safeSessionStorage.getItem('dashboard-last-good-summary');
      if (stored) lastGoodSummaryRef.current = JSON.parse(stored);
    }
  }, []);

  useEffect(() => {
    if (summary && !summary.degraded) {
      lastGoodSummaryRef.current = summary;
      safeSessionStorage.setItem('dashboard-last-good-summary', JSON.stringify(summary));
    }
  }, [summary]);

  const displayZones = summary?.degraded
    ? (lastGoodSummaryRef.current?.zones ?? summary?.zones)
    : summary?.zones;

  const isColdStartDegraded = !!(summary?.degraded && !lastGoodSummaryRef.current);

  const updating = userRefreshing !== null;

  const { billingStatus } = useBillingStatus();
  const { upgrade } = useUpgrade();

  const [showPostSignupUpgrade, setShowPostSignupUpgrade] = useState(false);

  useEffect(() => {
    if (billingStatus && !showPostSignupUpgrade) {
      const shown = safeLocalStorage.getItem('tinyops_post_signup_upgrade_shown');
      if (shown === '1') return;
      const justOnboarded = safeSessionStorage.getItem('tinyops_just_onboarded');
      const plan = searchParams.get('suggested_plan');
      if (justOnboarded && plan && billingStatus.plan === 'free') {
        setShowPostSignupUpgrade(true);
      }
    }
  }, [billingStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  const [ruleNames, setRuleNames] = useState<Map<string, string>>(new Map());
  const [ruleNamesError, setRuleNamesError] = useState(false);
  useEffect(() => {
    apiClient.getRules().then((res) => {
      setRuleNames(new Map(res.data.map((r) => [r.id, r.name])));
      setRuleNamesError(false);
    }).catch((e) => {
      console.error('Failed to load rule names:', e);
      setRuleNamesError(true);
    });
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

  if (error && !summary && !analytics) {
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

  const isEmpty = !summaryLoading && summary && summary.activePacks === 0;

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

  const zones = displayZones ?? [];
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
  const showAllQuiet = !summary?.degraded && allHealthy && totalExecs > 0 && totalFailures === 0;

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

        {summary?.degraded && !isStale && (
          <div
            role="status"
            aria-live="polite"
            className="text-xs text-muted-foreground bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded-md px-3 py-2 flex items-center gap-2 mb-2"
          >
            <span className="size-1.5 rounded-full bg-amber-400 shrink-0" aria-hidden="true" />
            <span>
              Activity charts are temporarily unavailable. Protection scores and rules are running normally.
              <button
                onClick={() => { setUserRefreshing('manual'); refreshSummary(); }}
                disabled={summaryLoading}
                className={cn(
                  'ml-1 underline hover:no-underline',
                  summaryLoading && 'opacity-50 cursor-not-allowed no-underline',
                )}
              >
                {summaryLoading ? 'Retrying...' : 'Retry now'}
              </button>
            </span>
          </div>
        )}

        <div id="dashboard-content" className="transition-opacity duration-150">
          <DashboardGrid>
            <AttentionBanner zones={zones} />
            {showPostSignupUpgrade && (
              <div className="col-span-full">
                <PostSignupUpgradeCard
                  suggestedPlan={(searchParams.get('suggested_plan') as 'pro' | 'team' | 'business') ?? 'pro'}
                  onDismiss={() => {
                    setShowPostSignupUpgrade(false);
                    safeLocalStorage.setItem('tinyops_post_signup_upgrade_shown', '1');
                  }}
                  onUpgrade={() => {
                    safeLocalStorage.setItem('tinyops_post_signup_upgrade_shown', '1');
                    upgrade((searchParams.get('suggested_plan') as 'pro' | 'team') ?? 'pro', 'monthly');
                  }}
                />
              </div>
            )}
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
            <div className={cn(
              'col-span-full md:col-span-4 xl:col-span-4 transition-opacity duration-150',
              (userRefreshing === 'period' || userRefreshing === 'repo') && analyticsLoading ? 'opacity-70' : '',
            )}>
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

            {/* Integration Health */}
            <div className="col-span-full lg:col-span-1">
              <WidgetErrorBoundary>
                <IntegrationHealthWidget />
              </WidgetErrorBoundary>
            </div>

            {/* Billing Health */}
            {billingStatus?.hasStripeCustomer && billingStatus?.isBillingManager && (
              <div className="col-span-full">
                <WidgetErrorBoundary>
                  <BillingHealthCard />
                </WidgetErrorBoundary>
              </div>
            )}

            {/* Protection Pulse */}
            {analytics && !summary?.degraded && zones.length > 0 && (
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
                <RecentActivity
                  ruleNames={ruleNames}
                  ruleNamesError={ruleNamesError}
                  onRetryRuleNames={async () => {
                    const res = await apiClient.getRules();
                    const map = new Map(res.data.map((r) => [r.id, r.name]));
                    setRuleNames(map);
                    setRuleNamesError(false);
                    return map;
                  }}
                />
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
