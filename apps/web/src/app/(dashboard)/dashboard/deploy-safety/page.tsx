'use client';

import { useEffect, useState, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useRepoContext } from '@/contexts/repo-context';
import { ScopeBadge } from '@/components/dashboard/scope-badge';
import { FeatureCallout } from '@/components/dashboard/feature-callout';
import { motion } from 'framer-motion';
import { Rocket, ArrowRight, Settings, ShieldCheck, Lock } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { usePermissions } from '@/hooks/use-permissions';
import { PageTransition, StaggerList, StaggerItem } from '@/components/ui/motion';
import { WidgetErrorBoundary } from '@/components/ui/widget-error-boundary';
import { MiniSparkline } from '@/components/ui/mini-sparkline';
import { TrendDelta } from '@/components/ui/trend-delta';
import { StatusPulse } from '@/components/ui/status-pulse';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { PeriodToggle, type Period } from '@/components/dashboard/period-toggle';
import { WaitingForDataState } from '@/components/dashboard/waiting-for-data';
import { SafeToDeployBanner } from '@/components/deploy-safety/safe-to-deploy';
import { DeployTimeline, type DeployEvent } from '@/components/deploy-safety/deploy-timeline';
import { RiskHeatmap, type HeatmapCell } from '@/components/deploy-safety/risk-heatmap';
import { SafetyChecks, type SafetyCheck } from '@/components/deploy-safety/safety-checks';
import { RollbackButton } from '@/components/deploy-safety/rollback-button';
import { ShadowGateReport } from '@/components/deploy-safety/shadow-gate-report';
import { apiClient } from '@/lib/api-client';
import { usePoll } from '@/hooks/use-poll';
import { Skeleton } from '@/components/ui/skeleton';
import { FullPageError } from '@/components/ui/full-page-error';
import { formatErrorForUser } from '@/lib/format-error';
import { formatRelative } from '@/lib/format-time';
import { FeedbackLink } from '@/components/dashboard/feedback-link';
import { DEPLOY_SAFETY_PACK_ID, DEPLOY_SAFETY_RULES } from '@tinyops/shared';
import type { PackAnalytics, DeploySafetyStatus } from '@tinyops/shared';

const STORAGE_KEY = 'tinyops-period';

interface PackStatusResponse {
  packId: string;
  activated: boolean;
  ruleCount: number;
  missingOptionalRules: string[];
}

type SourceStatus = 'ok' | 'stale' | 'failed';
interface SourceHealth {
  analytics: SourceStatus;
  businessHours: SourceStatus;
  freeze: SourceStatus;
  timezone: SourceStatus;
  ci: SourceStatus;
  deploy: SourceStatus;
  config: SourceStatus;
}

function DataSourceIndicator({
  status,
  label,
  onRetry,
}: {
  status: SourceStatus;
  label: string;
  onRetry?: () => void;
}) {
  if (status === 'ok') return null;
  const message = status === 'stale' ? `${label} data may be stale` : `${label} unavailable`;
  return (
    <div className="flex items-center gap-1.5 text-xs mt-2" role="status" aria-live="polite">
      <StatusPulse
        status={status === 'stale' ? 'warning' : 'critical'}
        size="sm"
      />
      <span className="text-content-secondary">
        {message}
      </span>
      {onRetry && (
        <button
          onClick={onRetry}
          className="text-xs text-primary hover:underline ml-1"
          aria-label={`Retry loading ${label} data`}
        >
          Retry
        </button>
      )}
    </div>
  );
}

function computeSafetyStatus(
  analytics: PackAnalytics | null,
  businessHours: boolean,
  frozen: boolean,
  timezone: string,
  ciStatus: string = 'unknown',
  ciFetchFailed: boolean = false,
): DeploySafetyStatus & { degraded?: boolean; ciStatus?: string } {
  const recentFailures = analytics?.recentEvents.filter((e) => e.status === 'failure').length ?? 0;
  const lastEvent = analytics?.recentEvents[0];
  const reasons: string[] = [];
  let status: DeploySafetyStatus['status'] = 'safe';
  let degraded = false;

  if (frozen) {
    reasons.push('Deploy freeze is currently active');
    status = 'warning';
  }
  if (ciStatus === 'failure') {
    reasons.push('CI checks are failing on latest commit');
    status = 'warning';
  }
  if (recentFailures >= 3) {
    reasons.push(`${recentFailures} failed checks in the last period`);
    status = 'warning';
  } else if (recentFailures > 0) {
    reasons.push(`${recentFailures} failed check${recentFailures > 1 ? 's' : ''} recently`);
    if (status === 'safe') status = 'caution';
  }
  if (ciStatus === 'pending') {
    reasons.push('CI checks still running');
    if (status === 'safe') status = 'caution';
  }
  if (!businessHours) {
    reasons.push('Outside configured business hours');
    if (status === 'safe') status = 'caution';
  }
  if (ciStatus === 'unknown' && ciFetchFailed) {
    degraded = true;
  }
  if (reasons.length === 0) {
    reasons.push('All checks passing. Within business hours. No freeze active.');
  }

  return {
    status,
    reasons,
    timezone,
    businessHoursActive: businessHours,
    freezeActive: frozen,
    recentFailureCount: recentFailures,
    lastDeployAt: lastEvent?.triggeredAt ?? null,
    lastDeployStatus: lastEvent?.status ?? null,
    degraded,
    ciStatus,
  };
}

function buildHeatmapData(analytics: PackAnalytics | null): HeatmapCell[] {
  if (!analytics) return [];
  const cells = new Map<string, HeatmapCell>();
  for (const event of analytics.recentEvents) {
    const d = new Date(event.triggeredAt);
    const day = d.getDay();
    const hour = d.getHours();
    const key = `${day}-${hour}`;
    const existing = cells.get(key) ?? { day, hour, count: 0, riskLevel: 'none' as const };
    existing.count++;
    const isFridayEvening = day === 5 && hour >= 16;
    const isWeekend = day === 0 || day === 6;
    const isLateNight = hour >= 22 || hour < 6;
    if (isFridayEvening || isWeekend) existing.riskLevel = 'high';
    else if (isLateNight) existing.riskLevel = 'medium';
    else if (existing.riskLevel === 'none') existing.riskLevel = 'low';
    cells.set(key, existing);
  }
  return Array.from(cells.values());
}

function buildSafetyChecks(analytics: PackAnalytics | null): SafetyCheck[] {
  if (!analytics || analytics.recentEvents.length === 0) return [];
  const latestByRule = new Map<string, PackAnalytics['recentEvents'][0]>();
  for (const event of analytics.recentEvents) {
    if (!latestByRule.has(event.ruleId)) latestByRule.set(event.ruleId, event);
  }
  return Array.from(latestByRule.values()).map((e) => ({
    name: e.ruleName,
    status: e.status === 'success' ? 'passed' as const : e.status === 'failure' ? 'failed' as const : 'skipped' as const,
    detail: e.detail,
    ruleId: e.ruleId,
  }));
}

function buildTimelineEvents(analytics: PackAnalytics | null): DeployEvent[] {
  if (!analytics) return [];
  return analytics.recentEvents.map((e) => {
    const d = new Date(e.triggeredAt);
    const isFridayEvening = d.getDay() === 5 && d.getHours() >= 16;
    const isWeekend = d.getDay() === 0 || d.getDay() === 6;
    return {
      id: e.id,
      ruleId: e.ruleId,
      ruleName: e.ruleName,
      status: e.status === 'success' ? 'success' as const : e.status === 'failure' ? 'failure' as const : 'warning' as const,
      triggeredAt: e.triggeredAt,
      detail: e.detail,
      riskLevel: isFridayEvening || isWeekend ? 'high' as const : 'low' as const,
      riskReason: isFridayEvening ? 'Friday evening deploy' : isWeekend ? 'Weekend deploy' : undefined,
    };
  });
}

export default function DeploySafetyPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { canManagePacks } = usePermissions();

  const [loading, setLoading] = useState(true);
  const [packStatus, setPackStatus] = useState<PackStatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [period, setPeriodState] = useState<Period>(() => {
    const url = searchParams.get('period');
    if (url === '24h' || url === '7d' || url === '30d') return url;
    if (typeof window !== 'undefined') {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored === '24h' || stored === '7d' || stored === '30d') return stored;
    }
    return '7d';
  });

  const setPeriod = (p: Period) => {
    setPeriodState(p);
    localStorage.setItem(STORAGE_KEY, p);
    const params = new URLSearchParams(window.location.search);
    params.set('period', p);
    router.replace(`?${params}`, { scroll: false });
  };

  const loadPackStatus = () => {
    setLoading(true);
    setError(null);
    apiClient
      .getPackStatus(DEPLOY_SAFETY_PACK_ID)
      .then((status) => setPackStatus(status))
      .catch((e) => { setError(formatErrorForUser(e)); })
      .finally(() => setLoading(false));
  };

  useEffect(() => { loadPackStatus(); }, []);

  const { activeRepo } = useRepoContext();
  const repoArg = activeRepo ?? undefined;

  const { data: pollData, loading: analyticsLoading, refresh } = usePoll<{
    analytics: PackAnalytics;
    businessHours: boolean;
    frozen: boolean;
    timezone: string;
    ciStatus: string;
    ciErrorType?: 'fetch_failed' | 'no_data';
    ciFetchFailed: boolean;
    deployStatus: { latestDeploy: Record<string, unknown> | null; vercelConnected: boolean; errorType?: 'fetch_failed' };
    packConfig: { healthUrl?: string; vercelProject?: string };
    sourceHealth: SourceHealth;
  }>(
    async () => {
      const results = await Promise.allSettled([
        apiClient.getPackAnalytics(DEPLOY_SAFETY_PACK_ID, period, repoArg),
        apiClient.getBusinessHoursStatus(),
        apiClient.getFreezeStatus(),
        apiClient.getTimezone(),
        apiClient.getCiStatus(repoArg),
        apiClient.getDeployStatus(),
        apiClient.getDeploySafetyConfig(),
      ]);

      const analytics = results[0].status === 'fulfilled' ? results[0].value : null;
      const bhStatus = results[1].status === 'fulfilled' ? results[1].value : { isBusinessHours: true };
      const freezeStatus = results[2].status === 'fulfilled' ? results[2].value : { frozen: false, activeWindow: null };
      const tzData = results[3].status === 'fulfilled' ? results[3].value : { timezone: 'UTC' };
      const ciData = results[4].status === 'fulfilled' ? results[4].value : { ciStatus: 'unknown' as const, lastRunAt: null, workflowName: null, errorType: 'fetch_failed' as const };
      const deployData = results[5].status === 'fulfilled' ? results[5].value : { latestDeploy: null, vercelConnected: false, errorType: 'fetch_failed' as const };
      const configData = results[6].status === 'fulfilled' ? results[6].value : {};

      const sourceHealth: SourceHealth = {
        analytics: results[0].status === 'fulfilled' ? 'ok' : 'failed',
        businessHours: results[1].status === 'fulfilled' ? 'ok' : 'failed',
        freeze: results[2].status === 'fulfilled' ? 'ok' : 'failed',
        timezone: results[3].status === 'fulfilled' ? 'ok' : 'failed',
        ci: results[4].status === 'fulfilled'
          ? ((results[4].value as typeof ciData).errorType === 'fetch_failed' ? 'stale' : 'ok')
          : 'failed',
        deploy: results[5].status === 'fulfilled'
          ? ((results[5].value as typeof deployData).errorType === 'fetch_failed' ? 'stale' : 'ok')
          : 'failed',
        config: results[6].status === 'fulfilled' ? 'ok' : 'failed',
      };

      return {
        analytics: analytics as PackAnalytics,
        businessHours: bhStatus.isBusinessHours,
        frozen: freezeStatus.frozen,
        timezone: tzData.timezone,
        ciStatus: ciData.ciStatus,
        ciErrorType: ciData.errorType,
        ciFetchFailed: results[4].status === 'rejected' || ciData.errorType === 'fetch_failed',
        deployStatus: { latestDeploy: deployData.latestDeploy, vercelConnected: deployData.vercelConnected, errorType: deployData.errorType },
        packConfig: configData as { healthUrl?: string; vercelProject?: string },
        sourceHealth,
      };
    },
    60_000,
    packStatus?.activated ?? false,
  );

  const refreshTimerRef = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    if (!packStatus?.activated) return;
    clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(() => refresh(), 300);
    return () => clearTimeout(refreshTimerRef.current);
  }, [period, activeRepo, packStatus?.activated, refresh]);

  useEffect(() => {
    window.addEventListener('tinyops:integrations-changed', refresh);
    return () => window.removeEventListener('tinyops:integrations-changed', refresh);
  }, [refresh]);

  const analytics = pollData?.analytics ?? null;
  const safetyStatus = pollData
    ? computeSafetyStatus(analytics, pollData.businessHours, pollData.frozen, pollData.timezone, pollData.ciStatus, pollData.ciFetchFailed)
    : null;
  const deployStatus = pollData?.deployStatus ?? null;
  const latestDeploy = deployStatus?.latestDeploy as { uid: string; url: string; state: string; createdAt: string; commitSha?: string; commitMessage?: string; commitAuthor?: string } | null;
  const packConfig = pollData?.packConfig ?? {};
  const hasHealthUrl = !!packConfig.healthUrl;

  if (loading) {
    return (
      <PageTransition className="space-y-6">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-32 w-full rounded-2xl" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-24" />)}
        </div>
      </PageTransition>
    );
  }

  if (error) {
    return (
      <PageTransition>
        <FullPageError title="Unable to check setup status" detail={error} onRetry={loadPackStatus} />
      </PageTransition>
    );
  }

  // Discovery / inactive state
  if (!packStatus?.activated) {
    const liveRules = Object.values(DEPLOY_SAFETY_RULES).filter((r) => r.status === 'live');
    const roadmapRules = Object.values(DEPLOY_SAFETY_RULES).filter((r) => r.status === 'coming_soon');

    return (
      <PageTransition className="flex flex-col items-center justify-center min-h-[60vh]">
        <div className="w-full max-w-lg text-center space-y-8">
          <motion.div
            animate={{ rotate: [0, -5, 5, 0] }}
            transition={{ duration: 2, ease: 'easeInOut' }}
            className="flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/10 mx-auto"
          >
            <Rocket className="h-8 w-8 text-accent" />
          </motion.div>

          <div>
            <h1 className="text-2xl font-semibold text-content-primary mb-2">
              Stay informed on every deploy
            </h1>
            <p className="text-sm text-content-tertiary max-w-md mx-auto">
              Get Slack notifications when code ships to main. Catch risky late-week pushes before they cause weekend incidents.
            </p>
          </div>

          <div className="space-y-2 text-left">
            {liveRules.map((rule) => (
              <div key={rule.name} className="flex items-center gap-3 rounded-lg border border-edge p-3">
                <Rocket className="h-4 w-4 text-content-tertiary shrink-0" />
                <div className="flex-1">
                  <p className="text-sm text-content-primary">{rule.name}</p>
                  <p className="text-xs text-content-tertiary">{rule.description}</p>
                </div>
              </div>
            ))}
          </div>

          {roadmapRules.length > 0 && (
            <details className="text-left">
              <summary className="text-xs text-content-tertiary cursor-pointer hover:text-content-secondary">
                Roadmap ({roadmapRules.length} planned {roadmapRules.length === 1 ? 'addition' : 'additions'})
              </summary>
              <div className="mt-2 space-y-2">
                {roadmapRules.map((rule) => (
                  <div key={rule.name} className="flex items-center gap-3 rounded-lg border border-edge/50 p-3 opacity-60">
                    <Rocket className="h-4 w-4 text-content-tertiary shrink-0" />
                    <div className="flex-1">
                      <p className="text-sm text-content-tertiary">{rule.name}</p>
                      <p className="text-xs text-content-tertiary">{rule.description}</p>
                    </div>
                    <span className="text-2xs text-content-tertiary bg-surface-tertiary px-2 py-0.5 rounded-full">Planned</span>
                  </div>
                ))}
              </div>
            </details>
          )}

          {canManagePacks ? (
            <Button size="lg" className="w-full" onClick={() => router.push(`/onboarding?pack=${DEPLOY_SAFETY_PACK_ID}`)}>
              Set up Deploy Safety
              <ArrowRight className="h-4 w-4" />
            </Button>
          ) : (
            <div className="space-y-2">
              <Button disabled className="w-full opacity-60 cursor-not-allowed" size="lg">
                <Lock className="h-4 w-4" />
                Your admin can enable this pack
              </Button>
              <Link href="/team" className="text-xs text-accent hover:underline block text-center">
                View team roles
              </Link>
            </div>
          )}
        </div>
      </PageTransition>
    );
  }

  // Waiting for data state
  if (analytics && analytics.totalExecutions === 0) {
    return (
      <PageTransition className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold text-content-primary">Deploy Safety</h1>
            <p className="text-sm text-content-tertiary mt-1">Setting up...</p>
          </div>
          <IconButton
            icon={<Settings className="h-4 w-4" />}
            label="Deploy Safety settings"
            variant="ghost"
            onClick={() => router.push('/dashboard/deploy-safety/settings')}
          />
        </div>
        <WaitingForDataState
          packName="Deploy Safety"
          expectedTimeline="Deploy Safety monitors pushes to your main branch via GitHub webhooks. First data arrives after your next push to main."
          settingsLink="/integrations"
        />
      </PageTransition>
    );
  }

  // Activated dashboard
  const totalExecs = analytics?.totalExecutions ?? 0;
  const successRate = analytics?.successRate ?? 0;
  const prevSuccessRate = analytics?.previousSuccessRate ?? 0;
  const trendValues = analytics?.trend.map((t) => t.total) ?? [];
  const timelineEvents = buildTimelineEvents(analytics);
  const heatmapData = buildHeatmapData(analytics);
  const safetyChecks = buildSafetyChecks(analytics);
  const failureCount = analytics?.recentEvents.filter((e) => e.status === 'failure').length ?? 0;

  return (
    <PageTransition className="space-y-6">
      <FeatureCallout
        slug="deploy-safety-health-checks"
        title="Automated deployment monitoring with real-time health checks."
        actionLabel="Configure checks"
        actionHref="/dashboard/deploy-safety/settings"
        publishedDate="2026-04-20"
      />
      <ScopeBadge />
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-content-primary">Deploy Safety</h1>
          <p className="text-sm text-content-tertiary mt-1">
            Data from: Deploy Safety rule checks via GitHub webhooks.
            {analytics?.lastCheckedAt && ` Last synced ${formatRelative(analytics.lastCheckedAt)}.`}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <PeriodToggle value={period} onChange={setPeriod} />
          <IconButton
            icon={<Settings className="h-4 w-4" />}
            label="Deploy Safety settings"
            variant="ghost"
            onClick={() => router.push('/dashboard/deploy-safety/settings')}
          />
        </div>
      </div>

      {/* Safe to Deploy Banner — HERO */}
      {safetyStatus && (
        <WidgetErrorBoundary>
          <SafeToDeployBanner
            safetyStatus={safetyStatus.status}
            reasons={safetyStatus.reasons}
            lastDeployAt={safetyStatus.lastDeployAt}
            lastDeployStatus={safetyStatus.lastDeployStatus}
            timezone={safetyStatus.timezone}
            verifiedAt={new Date().toISOString()}
            degraded={safetyStatus.degraded}
            ciStatus={safetyStatus.ciStatus as 'success' | 'failure' | 'pending' | 'unknown' | undefined}
            latestDeployUrl={latestDeploy?.url}
            vercelConnected={deployStatus?.vercelConnected}
          >
            <div className="flex items-center gap-2 ml-auto shrink-0">
              <RollbackButton
                project={packConfig.vercelProject ?? null}
                vercelConnected={deployStatus?.vercelConnected ?? false}
                canManage={canManagePacks}
                latestDeploy={latestDeploy}
                onRollbackComplete={() => refresh()}
              />
            </div>
          </SafeToDeployBanner>
        </WidgetErrorBoundary>
      )}

      {/* Onboarding nudges */}
      {!hasHealthUrl && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-xl border border-accent/20 bg-accent/5 p-4 flex items-center justify-between"
        >
          <p className="text-sm text-content-secondary">
            Add a health endpoint to get post-deploy monitoring
          </p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => router.push('/dashboard/deploy-safety/settings')}
          >
            Configure
          </Button>
        </motion.div>
      )}

      {!deployStatus?.vercelConnected && !deployStatus?.errorType && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-xl border border-edge/50 bg-surface-secondary/50 p-4 flex items-center justify-between"
        >
          <p className="text-sm text-content-secondary">
            Connect Vercel to unlock one-click rollback and deployment health monitoring.
          </p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => router.push('/integrations')}
          >
            Connect Vercel
          </Button>
        </motion.div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Row 1: Stat Cards */}
        <div className="lg:col-span-full">
          <StaggerList className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StaggerItem>
              <div className="rounded-xl border border-edge bg-surface-secondary p-4">
                <div className="flex items-center gap-1 mb-2">
                  <p className="text-2xs font-medium uppercase tracking-wider text-content-tertiary">Deploys This Period</p>
                  <InfoTooltip text="Number of deploy events detected in the selected time range" />
                </div>
                <div className="flex items-center gap-2">
                  <p className="text-xl font-mono font-semibold text-content-primary">{totalExecs}</p>
                  {analytics && analytics.previousTotalExecutions > 0 && (
                    <TrendDelta current={totalExecs} previous={analytics.previousTotalExecutions} format="absolute" />
                  )}
                </div>
                {trendValues.length > 1 && <MiniSparkline data={trendValues} width={60} height={18} />}
                <DataSourceIndicator
                  status={pollData?.sourceHealth.analytics ?? 'ok'}
                  label="Analytics"
                  onRetry={refresh}
                />
              </div>
            </StaggerItem>
            <StaggerItem>
              <div className="rounded-xl border border-edge bg-surface-secondary p-4">
                <p className="text-2xs font-medium uppercase tracking-wider text-content-tertiary mb-2">Success Rate</p>
                <div className="flex items-center gap-2">
                  <p className="text-xl font-mono font-semibold text-content-primary">{successRate}%</p>
                  {prevSuccessRate > 0 && <TrendDelta current={successRate} previous={prevSuccessRate} />}
                </div>
                <DataSourceIndicator
                  status={pollData?.sourceHealth.ci ?? 'ok'}
                  label="CI"
                  onRetry={refresh}
                />
              </div>
            </StaggerItem>
            <StaggerItem>
              <div className="rounded-xl border border-edge bg-surface-secondary p-4">
                <p className="text-2xs font-medium uppercase tracking-wider text-content-tertiary mb-2">Issues Caught</p>
                <p className="text-xl font-mono font-semibold text-content-primary">{failureCount}</p>
              </div>
            </StaggerItem>
            <StaggerItem>
              <div className="rounded-xl border border-edge bg-surface-secondary p-4">
                <p className="text-2xs font-medium uppercase tracking-wider text-content-tertiary mb-2">Last Deploy</p>
                <div className="flex items-center gap-2">
                  {analytics?.lastCheckedAt ? (
                    <>
                      <p className="text-sm font-mono text-content-primary">{formatRelative(analytics.lastCheckedAt)}</p>
                      <StatusPulse status="active" />
                    </>
                  ) : (
                    <p className="text-sm text-content-tertiary">None yet</p>
                  )}
                </div>
                <DataSourceIndicator
                  status={pollData?.sourceHealth.deploy ?? 'ok'}
                  label="Deploy"
                  onRetry={refresh}
                />
              </div>
            </StaggerItem>
          </StaggerList>
        </div>

        {/* Row 2: Deploy Timeline + Risk Heatmap */}
        <div className="lg:col-span-8">
          <WidgetErrorBoundary>
            <div className="rounded-xl border border-edge bg-surface-secondary p-5">
              <p className="text-xs font-medium uppercase tracking-wider text-content-tertiary mb-4">
                Deploy Timeline
              </p>
              <DeployTimeline
                events={timelineEvents}
                loading={analyticsLoading}
                emptyMessage="No deploy events this period."
              />
            </div>
          </WidgetErrorBoundary>
        </div>
        <div className="lg:col-span-4">
          <WidgetErrorBoundary>
            <div className="rounded-xl border border-edge bg-surface-secondary p-5">
              <p className="text-xs font-medium uppercase tracking-wider text-content-tertiary mb-4">
                Deploy Risk Patterns
              </p>
              <RiskHeatmap data={heatmapData} loading={analyticsLoading} />
            </div>
          </WidgetErrorBoundary>
        </div>

        {/* Row 3: Safety Checks + Rule Status */}
        <div className="lg:col-span-8">
          <WidgetErrorBoundary>
            <SafetyChecks checks={safetyChecks} loading={analyticsLoading} />
          </WidgetErrorBoundary>
        </div>
        <div className="lg:col-span-4">
          <div className="rounded-xl border border-edge bg-surface-secondary p-5">
            <p className="text-xs font-medium uppercase tracking-wider text-content-tertiary mb-3">
              Active Rules
            </p>
            <div className="space-y-2">
              {Object.values(DEPLOY_SAFETY_RULES)
                .filter((r) => r.status === 'live')
                .map((rule) => (
                  <div key={rule.name} className="flex items-center gap-2">
                    <div className="h-2 w-2 rounded-full bg-success" />
                    <span className="text-xs text-content-primary">{rule.name}</span>
                  </div>
                ))}
              {Object.values(DEPLOY_SAFETY_RULES)
                .filter((r) => r.status === 'coming_soon')
                .map((rule) => (
                  <div key={rule.name} className="flex items-center gap-2 opacity-50">
                    <div className="h-2 w-2 rounded-full bg-content-tertiary" />
                    <span className="text-xs text-content-tertiary">{rule.name}</span>
                    <span className="text-2xs bg-surface-tertiary px-1.5 py-0.5 rounded-full">Planned</span>
                  </div>
                ))}
            </div>
          </div>
        </div>

        {/* Shadow Gate Report */}
        <div className="lg:col-span-full">
          <WidgetErrorBoundary>
            <ShadowGateReport summary={null} loading={analyticsLoading} />
          </WidgetErrorBoundary>
        </div>

        {/* Row 4: Freeze Window / Business Hours link */}
        <div className="lg:col-span-full">
          <div className="rounded-lg border border-edge bg-surface-secondary p-3 flex items-center justify-between">
            <div>
              <p className="text-sm text-content-primary">Work Hours & Freeze Windows</p>
              <p className="text-xs text-content-tertiary">
                {pollData?.businessHours ? 'Currently within work hours' : 'Outside work hours'}.
                {pollData?.frozen ? ' Freeze active.' : ' No freeze active.'}
                {pollData?.timezone ? ` (${pollData.timezone})` : ''}
              </p>
            </div>
            <Link href="/dashboard/schedules" className="text-xs text-accent hover:text-accent-muted transition-colors">
              Configure
            </Link>
          </div>
        </div>

        {/* All clear banner */}
        {totalExecs > 0 && failureCount === 0 && !pollData?.frozen && (
          <div className="lg:col-span-full rounded-xl border border-success/20 bg-success/5 p-4 text-center">
            <ShieldCheck className="h-5 w-5 text-success mx-auto mb-2" />
            <p className="text-sm text-content-secondary">
              No issues detected. All deploy checks passing.
            </p>
          </div>
        )}
      </div>
      <FeedbackLink context="Deploy Safety" />
    </PageTransition>
  );
}
