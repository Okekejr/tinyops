'use client';

import { useEffect, useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useRepoContext } from '@/contexts/repo-context';
import { ScopeBadge } from '@/components/dashboard/scope-badge';
import { motion } from 'framer-motion';
import { TrendingUp, ArrowRight, AlertCircle, ShieldCheck, Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Settings } from 'lucide-react';
import { usePermissions } from '@/hooks/use-permissions';
import Link from 'next/link';
import { PageTransition, StaggerList, StaggerItem } from '@/components/ui/motion';
import { WidgetErrorBoundary } from '@/components/ui/widget-error-boundary';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { TrendDelta } from '@/components/ui/trend-delta';
import { StatusPulse } from '@/components/ui/status-pulse';
import { MiniSparkline } from '@/components/ui/mini-sparkline';
import { PeriodToggle } from '@/components/dashboard/period-toggle';
import { usePeriod } from '@/hooks/use-period';
import { CostTrendChart } from '@/components/cost-guard/cost-trend-chart';
import { AlertHistory } from '@/components/cost-guard/alert-history';
import { RuleStatusCard } from '@/components/cost-guard/rule-status-card';
import { apiClient } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { usePoll } from '@/hooks/use-poll';
import { Skeleton } from '@/components/ui/skeleton';
import { FullPageError } from '@/components/ui/full-page-error';
import { formatErrorForUser } from '@/lib/format-error';
import { formatRelative } from '@/lib/format-time';
import { FeedbackLink } from '@/components/dashboard/feedback-link';
import { COST_GUARD_PACK_ID, COST_GUARD_RULES } from '@tinyops/shared';
import type { PackAnalytics } from '@tinyops/shared';
import { logger } from '@/lib/logger';

interface PackStatusResponse {
  packId: string;
  activated: boolean;
  ruleCount: number;
  missingOptionalRules: string[];
}

export default function CostGuardPage() {
  const router = useRouter();
  const { canManagePacks } = usePermissions();
  const { period, setPeriod, isHydrated } = usePeriod();
  const [animateReady, setAnimateReady] = useState(false);

  const [loading, setLoading] = useState(true);
  const [packStatus, setPackStatus] = useState<PackStatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [configuredThreshold, setConfiguredThreshold] = useState<number | null>(null);
  const [thresholdLoading, setThresholdLoading] = useState(true);

  const loadPackStatus = () => {
    setLoading(true);
    setError(null);
    apiClient
      .getPackStatus(COST_GUARD_PACK_ID)
      .then((status) => setPackStatus(status))
      .catch((e) => { setError(formatErrorForUser(e)); })
      .finally(() => setLoading(false));
  };

  useEffect(() => { loadPackStatus(); }, []);

  useEffect(() => {
    if (isHydrated) {
      requestAnimationFrame(() => setAnimateReady(true));
    }
  }, [isHydrated]);

  useEffect(() => {
    apiClient.getPackRules(COST_GUARD_PACK_ID)
      .then((rules) => {
        const budgetRule = (rules as Array<{ name: string; conditionConfig?: { value?: number } }>)
          .find(r => r.name === COST_GUARD_RULES.vercelBudgetAlert.name);
        if (budgetRule?.conditionConfig?.value != null) {
          setConfiguredThreshold(budgetRule.conditionConfig.value);
        }
      })
      .catch((err) => { logger.error('Failed to load cost guard config', { err }); })
      .finally(() => setThresholdLoading(false));
  }, []);

  const { activeRepo } = useRepoContext();
  const repoArg = activeRepo ?? undefined;

  const { data: analytics, loading: analyticsLoading, refresh } = usePoll<PackAnalytics>(
    () => apiClient.getPackAnalytics(COST_GUARD_PACK_ID, period, repoArg),
    60_000,
    (packStatus?.activated ?? false) && isHydrated,
  );

  const [periodRefreshing, setPeriodRefreshing] = useState(false);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    if (!packStatus?.activated) return;
    clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(() => {
      setPeriodRefreshing(true);
      refresh().catch(() => {
        void 0; // usePoll handles error state internally; suppress unhandled rejection
      }).finally(() => {
        setPeriodRefreshing(false);
      });
    }, 300);
    return () => {
      clearTimeout(refreshTimerRef.current);
      setPeriodRefreshing(false);
    };
  }, [period, activeRepo, packStatus?.activated, refresh]);

  if (loading) {
    return (
      <PageTransition className="space-y-6">
        <Skeleton className="h-8 w-48" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-32" />)}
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
    const liveRules = Object.values(COST_GUARD_RULES).filter((r) => r.status === 'live');
    const roadmapRules = Object.values(COST_GUARD_RULES).filter((r) => r.status === 'coming_soon');

    return (
      <PageTransition className="flex flex-col items-center justify-center min-h-[60vh]">
        <div className="w-full max-w-lg text-center space-y-8">
          <motion.div
            animate={{ rotate: [0, -5, 5, 0] }}
            transition={{ duration: 2, ease: 'easeInOut' }}
            className="flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/10 mx-auto"
          >
            <TrendingUp className="h-8 w-8 text-accent" />
          </motion.div>

          <div>
            <h1 className="text-2xl font-semibold text-content-primary mb-2">
              Monitor your cloud costs automatically
            </h1>
            <p className="text-sm text-content-tertiary max-w-md mx-auto">
              Get alerts before your Vercel bill surprises you. Set budget thresholds and get notified instantly.
            </p>
          </div>

          <div className="space-y-2 text-left">
            {liveRules.map((rule) => (
              <div key={rule.name} className="flex items-center gap-3 rounded-lg border border-edge p-3">
                <TrendingUp className="h-4 w-4 text-content-tertiary shrink-0" />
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
                    <TrendingUp className="h-4 w-4 text-content-tertiary shrink-0" />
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
            <Button size="lg" className="w-full" onClick={() => router.push(`/onboarding?pack=${COST_GUARD_PACK_ID}`)}>
              Set up Cost Guard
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


  // Activated dashboard
  const failedEvents = analytics?.recentEvents.filter((e) => e.status === 'failure') ?? [];
  const alertCount = failedEvents.length;
  const totalExecs = analytics?.totalExecutions ?? 0;
  const trendValues = analytics?.trend.map((t) => t.total) ?? [];
  const budgetThreshold = configuredThreshold;

  return (
    <PageTransition className="space-y-6">
      <ScopeBadge />
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-content-primary">Cost Guard</h1>
          <p className="text-sm text-content-tertiary mt-1">
            Data from: Cost Guard rule checks.
            {analytics?.lastCheckedAt && ` Last synced ${formatRelative(analytics.lastCheckedAt)}.`}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <PeriodToggle value={period} onChange={setPeriod} animate={animateReady} />
          <IconButton
            icon={<Settings className="h-4 w-4" />}
            label="Cost Guard settings"
            variant="ghost"
            onClick={() => router.push('/dashboard/cost-guard/settings')}
          />
        </div>
      </div>

      <div
        className={cn(
          'transition-opacity duration-150',
          periodRefreshing && 'opacity-70 pointer-events-none'
        )}
        aria-busy={periodRefreshing}
        aria-label="Cost analytics"
      >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Row 1: Budget bar + alerts summary */}
        <div className="lg:col-span-8">
          <WidgetErrorBoundary>
            <div className="rounded-xl border border-edge bg-surface-secondary p-5 space-y-4">
              {thresholdLoading ? (
                <Skeleton className="h-8 w-full" />
              ) : budgetThreshold === null ? (
                <div className="text-xs text-content-tertiary">
                  No budget threshold configured.{' '}
                  <Link href="/dashboard/cost-guard/settings" className="text-accent hover:underline">
                    Configure in settings
                  </Link>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-2xs font-medium uppercase tracking-wider text-content-tertiary">
                      Cost Monitoring
                    </span>
                    <span className="text-2xs text-content-tertiary">
                      Budget threshold: ${budgetThreshold}
                    </span>
                  </div>

                  <div className="flex items-center gap-3" role="status" aria-live="polite" aria-atomic="true">
                    <div className={cn(
                      'h-2 w-2 rounded-full',
                      alertCount === 0 ? 'bg-success' : alertCount >= 5 ? 'bg-danger' : 'bg-warning'
                    )} />
                    <p className={cn(
                      'text-2xl font-mono font-semibold',
                      alertCount === 0 ? 'text-success' : alertCount >= 5 ? 'text-danger' : 'text-warning'
                    )}>
                      {alertCount}
                    </p>
                    <div className="space-y-0.5">
                      <span className="text-sm text-content-secondary">
                        {alertCount === 1 ? 'alert' : 'alerts'} triggered
                      </span>
                      <span className="text-2xs text-content-tertiary block">
                        Rules fired when estimated costs approached ${budgetThreshold}
                      </span>
                    </div>
                  </div>

                  {alertCount === 0 && (
                    <p className="text-2xs text-success">
                      All clear — no cost threshold breaches this period.
                    </p>
                  )}

                  {alertCount > 0 && (
                    <div className="flex items-center justify-between">
                      <p className={cn(
                        'text-2xs',
                        alertCount <= 2 ? 'text-content-tertiary'
                        : alertCount <= 5 ? 'text-warning'
                        : 'text-danger'
                      )}>
                        {alertCount <= 2 ? 'Low alert activity this period.'
                        : alertCount <= 5 ? 'Moderate alert activity. Review cost trends.'
                        : 'High alert activity. Investigate cost spikes.'}
                      </p>
                      <Link
                        href="/executions?status=failure"
                        className="text-2xs text-accent hover:text-accent-hover"
                      >
                        View triggered alerts →
                      </Link>
                    </div>
                  )}
                </>
              )}
            </div>
          </WidgetErrorBoundary>
        </div>
        <div className="lg:col-span-4">
          <WidgetErrorBoundary>
            <div className="rounded-xl border border-edge bg-surface-secondary p-5 flex flex-col justify-between h-full">
              <div className="flex items-center gap-1.5 mb-2">
                <p className="text-2xs font-medium uppercase tracking-wider text-content-tertiary">
                  Checks This Period
                </p>
                <InfoTooltip text="Number of cost-related rule executions in this period" />
              </div>
              <div className="flex items-center gap-3">
                <p className="text-2xl font-mono font-semibold text-content-primary">{totalExecs}</p>
                {analytics && analytics.previousTotalExecutions > 0 && (
                  <TrendDelta current={totalExecs} previous={analytics.previousTotalExecutions} format="absolute" />
                )}
              </div>
              {trendValues.length > 1 && (
                <div className="mt-2">
                  <MiniSparkline data={trendValues} />
                </div>
              )}
            </div>
          </WidgetErrorBoundary>
        </div>

        {/* Row 2: Trend chart + alert history */}
        <div className="lg:col-span-8">
          <WidgetErrorBoundary>
            <CostTrendChart data={analytics?.trend ?? []} loading={analyticsLoading} />
          </WidgetErrorBoundary>
        </div>
        <div className="lg:col-span-4">
          <WidgetErrorBoundary>
            <AlertHistory events={analytics?.recentEvents ?? []} loading={analyticsLoading} />
          </WidgetErrorBoundary>
        </div>

        {/* Row 3: Rule status cards */}
        <div className="lg:col-span-full">
          <p className="text-xs font-medium uppercase tracking-wider text-content-tertiary mb-3">
            Active Rules
          </p>
          <StaggerList className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {Object.values(COST_GUARD_RULES)
              .filter((r) => r.status === 'live')
              .map((rule) => (
                <StaggerItem key={rule.name}>
                  <RuleStatusCard
                    name={rule.name}
                    description={rule.description}
                    status={rule.status}
                    unit={rule.unit}
                    defaultThreshold={rule.defaultThreshold}
                    configuredThreshold={rule.name === COST_GUARD_RULES.vercelBudgetAlert.name ? configuredThreshold : undefined}
                  />
                </StaggerItem>
              ))}
          </StaggerList>
        </div>

        {/* Alerts caught card (only if 10+) */}
        {alertCount >= 10 && (
          <div className="lg:col-span-full">
            <div className="rounded-xl border border-success/20 bg-success/5 p-5">
              <p className="text-2xs font-medium uppercase tracking-wider text-success mb-2">
                Alerts Caught <InfoTooltip text="Number of cost-related issues detected by your active rules" />
              </p>
              <p className="text-2xl font-mono font-semibold text-content-primary">{alertCount}</p>
            </div>
          </div>
        )}

        {/* All clear banner */}
        {totalExecs > 0 && alertCount === 0 && (
          <div className="lg:col-span-full rounded-xl border border-success/20 bg-success/5 p-4 text-center">
            <ShieldCheck className="h-5 w-5 text-success mx-auto mb-2" />
            <p className="text-sm text-content-secondary">
              No alerts. All checks passing.
            </p>
          </div>
        )}

        {/* Missing integrations hint */}
        {packStatus.missingOptionalRules.length > 0 && (
          <div className="lg:col-span-full flex items-center gap-3 rounded-xl border border-accent/20 bg-accent/5 px-4 py-3">
            <AlertCircle className="h-4 w-4 text-accent shrink-0" />
            <p className="text-sm text-content-secondary flex-1">
              Connect Supabase to enable row limit monitoring.
            </p>
            <button
              onClick={() => router.push('/integrations')}
              className="text-xs text-accent hover:text-accent-muted transition-colors shrink-0"
            >
              Connect &rarr;
            </button>
          </div>
        )}
      </div>
      </div>
      <FeedbackLink context="Cost Guard" />
    </PageTransition>
  );
}
