'use client';

import { useEffect, useState, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { ShieldCheck, ArrowRight, Check, Lock, AlertCircle, AlertTriangle, Settings } from 'lucide-react';
import Link from 'next/link';
import { usePermissions } from '@/hooks/use-permissions';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { PageTransition } from '@/components/ui/motion';
import { TrendDelta } from '@/components/ui/trend-delta';
import { WidgetErrorBoundary } from '@/components/ui/widget-error-boundary';
import { PeriodToggle, type Period } from '@/components/dashboard/period-toggle';
import { PackPreview } from '@/components/pr-health/pack-preview';
import { HealthScoreGauge } from '@/components/pr-health/health-score-gauge';
import { HealthSparkline } from '@/components/pr-health/health-sparkline';
import { RuleActivity } from '@/components/pr-health/rule-activity';
import { NotificationBell } from '@/components/pr-health/notification-bell';
import { UpgradeBanner } from '@/components/pr-health/upgrade-banner';
import { RepoSwitcher } from '@/components/pr-health/repo-switcher';
import { UpgradeModal } from '@/components/pr-health/upgrade-modal';
import { TeamInvitePrompt } from '@/components/pr-health/team-invite-prompt';
import { DegradedTimeline } from '@/components/pr-health/degraded-timeline';
import { ScanControls } from '@/components/pr-health/scan-controls';
import { FindingsPanel } from '@/components/pr-health/findings-panel';
import { OperationStuckWarning } from '@/components/pr-health/operation-stuck-warning';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';
import { usePoll } from '@/hooks/use-poll';
import { usePrHealthScan } from '@/hooks/use-pr-health-scan';
import { usePrHealthFindings } from '@/hooks/use-pr-health-findings';
import { useRepoContext } from '@/contexts/repo-context';
import { ScopeBadge } from '@/components/dashboard/scope-badge';
import { Skeleton } from '@/components/ui/skeleton';
import { DataFreshness } from '@/components/ui/data-freshness';
import type { PackStatus, HealthScore, Finding } from '@/lib/pr-health';
import { FINDINGS_PAGE_SIZE } from '@/lib/pr-health';
import type { PackAnalytics } from '@tinyops/shared';
import { FeedbackLink } from '@/components/dashboard/feedback-link';

const STORAGE_KEY = 'tinyops-period';
const PR_HEALTH_PACK_ID = 'pr-health';

export default function PrHealthPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { canManagePacks } = usePermissions();
  const { activeRepo } = useRepoContext();
  const [loading, setLoading] = useState(true);
  const [packStatus, setPackStatus] = useState<PackStatus | null>(null);
  const [healthScore, setHealthScore] = useState<HealthScore | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const [switchedRepo, setSwitchedRepo] = useState<string | null>(null);
  const [recoverySuccess, setRecoverySuccess] = useState(false);
  const recoveryTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const switchedRepoTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const mountedRef = useRef(true);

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

  const findingsHook = usePrHealthFindings({ canManage: canManagePacks });
  const scanHook = usePrHealthScan({
    repo: packStatus?.repo ?? null,
    enabled: packStatus?.activated ?? false,
    onScanComplete: (data) => {
      setHealthScore(data.score);
      findingsHook.setFindingsData(data);
    },
  });

  const repoArg = activeRepo ?? undefined;
  const { data: packAnalytics, refresh: refreshAnalytics, isStale: analyticsStale, isWarning: analyticsWarning, isFetching: analyticsFetching, lastSuccessAt: analyticsLastSuccess } = usePoll<PackAnalytics>(
    () => apiClient.getPackAnalytics(PR_HEALTH_PACK_ID, period, repoArg),
    60_000,
    packStatus?.activated ?? false,
  );

  const analyticsTimerRef = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    if (!packStatus?.activated) return;
    clearTimeout(analyticsTimerRef.current);
    analyticsTimerRef.current = setTimeout(() => refreshAnalytics(), 300);
    return () => clearTimeout(analyticsTimerRef.current);
  }, [period, activeRepo, packStatus?.activated, refreshAnalytics]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimeout(recoveryTimerRef.current);
      clearTimeout(switchedRepoTimerRef.current);
    };
  }, []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadData(); }, []);

  useEffect(() => {
    const handler = () => { loadData(); };
    window.addEventListener('tinyops:integrations-changed', handler);
    return () => window.removeEventListener('tinyops:integrations-changed', handler);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (packStatus?.monitoringStatus !== 'broken') return;
    const interval = setInterval(() => loadData(), 60_000);
    return () => clearInterval(interval);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [packStatus?.monitoringStatus]);

  const prevMonitoringStatusRef = useRef<string | undefined>();
  useEffect(() => {
    if (prevMonitoringStatusRef.current === 'broken' && packStatus?.monitoringStatus === 'active') {
      setRecoverySuccess(true);
      clearTimeout(recoveryTimerRef.current);
      recoveryTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setRecoverySuccess(false);
      }, 5000);
    }
    prevMonitoringStatusRef.current = packStatus?.monitoringStatus;
  }, [packStatus?.monitoringStatus]);

  useEffect(() => {
    if (searchParams.get('action') !== 'rescan') return;
    if (!packStatus?.activated || scanHook.refreshing) return;
    toast.info(`Re-scanning ${packStatus.repo}...`);
    scanHook.handleRefresh();
    const params = new URLSearchParams(searchParams.toString());
    params.delete('action');
    params.delete('repo');
    const qs = params.toString();
    router.replace(`${window.location.pathname}${qs ? `?${qs}` : ''}`, { scroll: false });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, packStatus?.activated]);

  const loadData = async () => {
    try {
      const status = (await apiClient.getPrHealthStatus()) as PackStatus;
      setPackStatus(status);

      if (status.activated && status.repo) {
        const [score, findingsRes, snoozedRes] = await Promise.all([
          apiClient.getPrHealthScore(status.repo) as Promise<HealthScore>,
          apiClient.getPrHealthFindings(status.repo, { limit: FINDINGS_PAGE_SIZE, offset: 0 }),
          apiClient.getSnoozedFindings().catch(() => ({ data: [] as Finding[], total: 0 })),
        ]);
        setHealthScore(score);
        findingsHook.setFindingsData({
          findings: findingsRes.data,
          findingsTotal: findingsRes.total,
          snoozedFindings: snoozedRes.data as Finding[],
          snoozedTotal: snoozedRes.total,
        });
        setConnectionError(null);
      }
    } catch (e) {
      const msg = (e as Error).message ?? '';
      if (msg.includes('token expired') || msg.includes('401')) {
        setConnectionError('GitHub connection lost. Please reconnect in Integrations.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSwitchComplete = async () => {
    try {
      const newStatus = (await apiClient.getPrHealthStatus()) as PackStatus;

      if (newStatus.activated && newStatus.repo) {
        const [newScore, newFindingsRes, snoozedRes] = await Promise.all([
          apiClient.getPrHealthScore(newStatus.repo) as Promise<HealthScore>,
          apiClient.getPrHealthFindings(newStatus.repo, { limit: FINDINGS_PAGE_SIZE, offset: 0 }),
          apiClient.getSnoozedFindings().catch(() => ({ data: [] as Finding[], total: 0 })),
        ]);

        setPackStatus(newStatus);
        setHealthScore(newScore);
        findingsHook.setFindingsData({
          findings: newFindingsRes.data,
          findingsTotal: newFindingsRes.total,
          snoozedFindings: snoozedRes.data as Finding[],
          snoozedTotal: snoozedRes.total,
        });

        setSwitchedRepo(newStatus.repo);
        clearTimeout(switchedRepoTimerRef.current);
        switchedRepoTimerRef.current = setTimeout(() => {
          if (mountedRef.current) setSwitchedRepo(null);
        }, 4000);
      } else {
        setPackStatus(newStatus);
        setHealthScore(null);
        findingsHook.clearAll();
      }
    } catch {
      toast.error('Failed to load new repository data. Showing previous data.');
    }
  };

  if (loading) {
    return (
      <PageTransition className="space-y-6">
        <Skeleton className="h-8 w-48" />
        <div className="grid grid-cols-4 gap-4">
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
        </div>
      </PageTransition>
    );
  }

  if (!packStatus?.activated) {
    return (
      <PageTransition className="flex flex-col items-center justify-center min-h-[60vh]">
        <div className="w-full max-w-lg text-center space-y-8">
          <motion.div
            animate={{ rotate: [0, -5, 5, 0] }}
            transition={{ duration: 2, ease: 'easeInOut' }}
            className="flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/10 mx-auto"
          >
            <ShieldCheck className="h-8 w-8 text-accent" />
          </motion.div>
          <div>
            <h1 className="text-2xl font-semibold text-content-primary mb-2">
              Monitor your pull requests automatically
            </h1>
            <p className="text-sm text-content-tertiary max-w-md mx-auto">
              5 intelligent rules that catch stale PRs, oversized changes, missing tests, slow reviews, and risky Friday merges.
            </p>
          </div>
          <PackPreview />
          <div className="space-y-3">
            {canManagePacks ? (
              <Button size="lg" className="w-full" onClick={() => router.push('/pr-health/onboarding')}>
                Protect this repo in 30 seconds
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
        </div>
      </PageTransition>
    );
  }

  const monitoringRepo = packStatus?.repo;
  const isMismatch = activeRepo && monitoringRepo && activeRepo !== monitoringRepo;

  return (
    <PageTransition className="space-y-6">
      <ScopeBadge />

      {isMismatch && (
        <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-warning/5 border border-warning/20">
          <AlertCircle className="h-4 w-4 text-warning shrink-0" />
          <p className="text-sm text-content-secondary flex-1">
            PR Health is monitoring <span className="font-medium text-content-primary">{monitoringRepo}</span>.
            Your filter is set to <span className="font-medium text-content-primary">{activeRepo}</span>.
          </p>
        </div>
      )}

      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-content-primary">PR Health</h1>
          <RepoSwitcher
            currentRepo={packStatus.repo!}
            healthScore={healthScore?.score ?? null}
            monitoringBroken={packStatus?.monitoringStatus === 'broken'}
            onSwitchComplete={handleSwitchComplete}
            onUpgradeClick={() => setShowUpgradeModal(true)}
            onNavigateToRecovery={canManagePacks ? () => router.push('/pr-health/onboarding?recover=true') : undefined}
            disabled={!canManagePacks}
            disabledTooltip="Admin or owner role required to switch repos"
          />
        </div>
        <div className="flex items-center gap-3">
          <ScanControls
            refreshing={scanHook.refreshing}
            scanInProgress={scanHook.scanInProgress}
            scanStartedAt={scanHook.scanStartedAt}
            scanTtlExpiresAt={scanHook.scanTtlExpiresAt}
            scanStalled={scanHook.scanStalled}
            stallLevel={scanHook.stallLevel}
            scanPartial={scanHook.scanPartial}
            justCompleted={scanHook.justCompleted}
            canManage={canManagePacks}
            lastScannedAt={healthScore?.scannedAt ?? null}
            monitoringBroken={packStatus?.monitoringStatus === 'broken'}
            onRefresh={scanHook.handleRefresh}
            onForceCancel={scanHook.handleForceCancel}
            onResetStall={scanHook.resetStallTimer}
          />
          <PeriodToggle value={period} onChange={setPeriod} />
          <NotificationBell
            findings={findingsHook.findings}
            onSnooze={canManagePacks ? findingsHook.handleSnooze : undefined}
            onDismiss={canManagePacks ? findingsHook.handleDismiss : undefined}
            pendingIds={findingsHook.pendingIds}
          />
          <IconButton
            icon={<Settings className="h-3.5 w-3.5" />}
            label="PR Health settings"
            variant="ghost"
            onClick={() => router.push('/dashboard/pr-health/settings')}
          />
        </div>
      </div>

      {connectionError && (
        <div className="flex items-center gap-3 rounded-xl border border-danger/20 bg-danger/5 px-4 py-3">
          <AlertCircle className="h-4 w-4 text-danger shrink-0" />
          <p className="text-sm text-danger flex-1">{connectionError}</p>
          <button
            onClick={() => router.push('/integrations')}
            className="text-xs text-accent hover:text-accent-muted transition-colors shrink-0"
          >
            Reconnect &rarr;
          </button>
        </div>
      )}

      {packStatus?.monitoringStatus === 'broken' && (
        <DegradedTimeline
          degradedAt={packStatus.degradedAt}
          degradedReason={packStatus.degradedReason}
          recoveryAttempts={packStatus.recoveryAttempts}
          lastRecoveryAt={packStatus.lastRecoveryAt}
          onReactivate={canManagePacks ? () => router.push('/pr-health/onboarding?recover=true') : undefined}
        />
      )}

      <AnimatePresence>
        {recoverySuccess && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="flex items-center gap-2 rounded-lg bg-success/10 border border-success/20 px-4 py-2"
            role="status"
          >
            <Check className="h-4 w-4 text-success" />
            <span className="text-sm text-content-secondary">
              Monitoring restored. Your next scan will begin shortly.
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {scanHook.scanStalled && scanHook.scanStartedAt && (
        <OperationStuckWarning
          operation="scan"
          startedAt={scanHook.scanStartedAt}
          ttlExpiresAt={scanHook.scanTtlExpiresAt}
          onForceCancel={async () => { await scanHook.handleForceCancel(); }}
          onKeepWaiting={() => scanHook.resetStallTimer()}
        />
      )}

      {!scanHook.scanInProgress && healthScore?.scannedAt && (Date.now() - new Date(healthScore.scannedAt).getTime()) > 24 * 60 * 60 * 1000 && (
        <motion.div
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center gap-2 px-3 py-2 rounded-lg bg-warning/5 border border-warning/10"
        >
          <AlertTriangle className="w-3.5 h-3.5 text-warning shrink-0" />
          <span className="text-xs text-content-secondary">Your health score may be outdated</span>
          <button
            onClick={scanHook.handleRefresh}
            disabled={scanHook.refreshing || !canManagePacks}
            className="text-xs text-accent hover:text-accent/80 font-medium ml-auto disabled:opacity-50"
          >
            Refresh now
          </button>
        </motion.div>
      )}

      <AnimatePresence>
        {switchedRepo && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="flex items-center gap-2 rounded-lg bg-success/10 border border-success/20 px-4 py-2"
          >
            <Check className="h-4 w-4 text-success" />
            <span className="text-sm text-content-secondary">
              Now monitoring {switchedRepo}
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      <DataFreshness
        lastSuccessAt={analyticsLastSuccess}
        isStale={analyticsStale}
        isWarning={analyticsWarning}
        isFetching={analyticsFetching}
        onRetry={refreshAnalytics}
        className="mb-2"
      />

      {healthScore && (
        <section aria-busy={analyticsFetching} className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-xl border border-edge bg-surface-secondary p-5 flex flex-col items-center justify-center">
            <HealthScoreGauge
              score={healthScore.score}
              size="md"
              scanPartial={scanHook.scanPartial}
              scannedCount={scanHook.scanScannedCount}
              totalCount={scanHook.scanTotalCount}
              onRescan={scanHook.handleRefresh}
              scanInProgress={scanHook.scanInProgress}
            />
            {packAnalytics && packAnalytics.previousSuccessRate > 0 && (
              <div className="mt-2">
                <TrendDelta
                  current={healthScore.score}
                  previous={Math.round(packAnalytics.previousSuccessRate)}
                  size="sm"
                />
                <span className="text-2xs text-content-tertiary ml-1">from last {period}</span>
              </div>
            )}
          </div>
          <StatCard label="Open PRs" value={healthScore.totalPrs} inverted />
          <StatCard label="Issues" value={healthScore.issues} inverted />
          <StatCard
            label="Avg Age"
            value={(() => {
              const stalePrs = findingsHook.findings.filter((f) => f.rule === 'stale_pr');
              if (stalePrs.length === 0) return '—';
              const avg = Math.round(stalePrs.reduce((sum, f) => sum + (f.value ?? 0), 0) / stalePrs.length);
              return `${avg}d`;
            })()}
            inverted
          />
        </section>
      )}

      {healthScore && (
        <FindingsPanel
          findings={findingsHook.findings}
          findingsTotal={findingsHook.findingsTotal}
          snoozedFindings={findingsHook.snoozedFindings}
          snoozedTotal={findingsHook.snoozedTotal}
          pendingIds={findingsHook.pendingIds}
          loadingMore={findingsHook.loadingMore}
          exactCount={findingsHook.exactCount}
          loadingExactCount={findingsHook.loadingExactCount}
          showSnoozed={findingsHook.showSnoozed}
          canManage={canManagePacks}
          onSnooze={findingsHook.handleSnooze}
          onDismiss={findingsHook.handleDismiss}
          onWake={findingsHook.handleWake}
          onLoadMore={() => findingsHook.loadMore(packStatus!.repo!)}
          onLoadExactCount={() => findingsHook.loadExactCount(packStatus!.repo!)}
          onToggleSnoozed={findingsHook.toggleSnoozed}
        />
      )}

      {healthScore && (
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-4">
          <WidgetErrorBoundary>
            <div className="rounded-xl border border-edge bg-surface-secondary p-5 space-y-3">
              <h2 className="text-xs font-medium uppercase tracking-wider text-content-tertiary">
                Health Trend
              </h2>
              <HealthSparkline
                data={
                  packAnalytics?.trend.map((point) =>
                    point.total > 0 ? Math.round((point.success / point.total) * 100) : 0
                  ) ?? [healthScore.score]
                }
                currentValue={healthScore.score}
                delta={
                  packAnalytics && packAnalytics.previousSuccessRate > 0
                    ? healthScore.score - Math.round(packAnalytics.previousSuccessRate)
                    : 0
                }
              />
            </div>
          </WidgetErrorBoundary>
          <div className="rounded-xl border border-edge bg-surface-secondary p-5 space-y-3">
            <h2 className="text-xs font-medium uppercase tracking-wider text-content-tertiary">
              Rule Activity
            </h2>
            <RuleActivity breakdown={healthScore.breakdown} />
          </div>
        </div>
      )}

      {packStatus?.repo && (
        <p className="text-xs text-content-tertiary">
          Monitoring {packStatus.repo}.{' '}
          <Link href="/integrations" className="text-accent hover:text-accent-muted transition-colors">
            Connect another repo
          </Link>{' '}
          to compare health across projects.
        </p>
      )}

      <UpgradeBanner activatedAt={packStatus.activatedAt} repo={packStatus.repo} onUpgradeClick={() => setShowUpgradeModal(true)} />
      <TeamInvitePrompt activatedAt={packStatus.activatedAt} findings={findingsHook.findings} />
      <UpgradeModal isOpen={showUpgradeModal} onClose={() => setShowUpgradeModal(false)} />
      <FeedbackLink context="PR Health" />
    </PageTransition>
  );
}

function StatCard({
  label,
  value,
  detail,
  inverted,
}: {
  label: string;
  value: string | number;
  detail?: React.ReactNode;
  inverted?: boolean;
}) {
  return (
    <div className="rounded-xl border border-edge bg-surface-secondary p-5">
      <p className="text-2xs text-content-tertiary font-medium uppercase tracking-wider mb-2">
        {label}
      </p>
      {detail ?? (
        <p className="text-2xl font-semibold text-content-primary">{value}</p>
      )}
    </div>
  );
}
