'use client';

import { useEffect, useState, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { ShieldCheck, ArrowRight, Check, Lock } from 'lucide-react';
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
import { AlertCard } from '@/components/pr-health/alert-card';
import { HealthSparkline } from '@/components/pr-health/health-sparkline';
import { RuleActivity } from '@/components/pr-health/rule-activity';
import { NotificationBell } from '@/components/pr-health/notification-bell';
import { UpgradeBanner } from '@/components/pr-health/upgrade-banner';
import { RepoSwitcher } from '@/components/pr-health/repo-switcher';
import { UpgradeModal } from '@/components/pr-health/upgrade-modal';
import { TeamInvitePrompt } from '@/components/pr-health/team-invite-prompt';
import { MonitoringDegradedBanner } from '@/components/pr-health/monitoring-degraded-banner';
import { DegradedTimeline } from '@/components/pr-health/degraded-timeline';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import { usePoll } from '@/hooks/use-poll';
import { useRepoContext } from '@/contexts/repo-context';
import { ScopeBadge } from '@/components/dashboard/scope-badge';
import { Skeleton } from '@/components/ui/skeleton';
import { BoundedCount } from '@/components/ui/bounded-count';
import { cn } from '@/lib/utils';
import type { PackStatus, HealthScore, Finding } from '@/lib/pr-health';
import type { PackAnalytics } from '@tinyops/shared';
import { FeedbackLink } from '@/components/dashboard/feedback-link';
import { formatRelativeTime } from '@/lib/format-relative-time';
import { formatDuration } from '@/lib/format-duration';
import { OperationStuckWarning } from '@/components/pr-health/operation-stuck-warning';
import { useAutoRecoveryToast } from '@/hooks/use-auto-recovery-toast';
import { RefreshCw, Settings, AlertCircle, AlertTriangle, Moon, ChevronDown } from 'lucide-react';

const STORAGE_KEY = 'tinyops-period';
const PR_HEALTH_PACK_ID = 'pr-health';
const FINDINGS_PAGE_SIZE = 25;

export default function PrHealthPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { canManagePacks } = usePermissions();
  const [loading, setLoading] = useState(true);
  const [packStatus, setPackStatus] = useState<PackStatus | null>(null);
  const [healthScore, setHealthScore] = useState<HealthScore | null>(null);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const [switchedRepo, setSwitchedRepo] = useState<string | null>(null);
  const [scanInProgress, setScanInProgress] = useState(false);
  const [scanPartial, setScanPartial] = useState(false);
  const [scanScannedCount, setScanScannedCount] = useState<number | undefined>();
  const [scanTotalCount, setScanTotalCount] = useState<number | undefined>();
  const [scanStartedAt, setScanStartedAt] = useState<string | null>(null);
  const [scanTtlExpiresAt, setScanTtlExpiresAt] = useState<string | null>(null);
  const [scanStalled, setScanStalled] = useState(false);
  const [scanWasAbandoned, setScanWasAbandoned] = useState(false);
  const [scanAbandonReason, setScanAbandonReason] = useState<string | null>(null);
  const [recoverySuccess, setRecoverySuccess] = useState(false);
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const [snoozedFindings, setSnoozedFindings] = useState<Finding[]>([]);
  const [findingsTotal, setFindingsTotal] = useState(0);
  const [findingsOffset, setFindingsOffset] = useState(0);
  const [snoozedTotal, setSnoozedTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [exactCount, setExactCount] = useState<number | null>(null);
  const [loadingExactCount, setLoadingExactCount] = useState(false);
  const [showSnoozed, setShowSnoozed] = useState(() => {
    if (typeof window !== 'undefined') return localStorage.getItem('tinyops-show-snoozed') === 'true';
    return false;
  });
  const prevMonitoringStatusRef = useRef<string | undefined>();
  const pollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollCancelledRef = useRef(false);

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

  const { activeRepo } = useRepoContext();
  const repoArg = activeRepo ?? undefined;

  const { data: packAnalytics, refresh: refreshAnalytics } = usePoll<PackAnalytics>(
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
    loadData();
  }, []);

  useEffect(() => {
    return () => {
      pollCancelledRef.current = true;
      if (pollTimeoutRef.current) {
        clearTimeout(pollTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const handler = () => { loadData(); };
    window.addEventListener('tinyops:integrations-changed', handler);
    return () => window.removeEventListener('tinyops:integrations-changed', handler);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!scanInProgress || !scanStartedAt) return;
    const timer = setInterval(() => {
      const elapsed = Date.now() - new Date(scanStartedAt).getTime();
      if (elapsed > 15_000) setScanStalled(true);
    }, 5000);
    return () => clearInterval(timer);
  }, [scanInProgress, scanStartedAt]);

  useEffect(() => {
    if (prevMonitoringStatusRef.current === 'broken' && packStatus?.monitoringStatus === 'active') {
      setRecoverySuccess(true);
      setTimeout(() => setRecoverySuccess(false), 5000);
    }
    prevMonitoringStatusRef.current = packStatus?.monitoringStatus;
  }, [packStatus?.monitoringStatus]);

  useEffect(() => {
    if (packStatus?.monitoringStatus !== 'broken') return;
    const interval = setInterval(() => loadData(), 60_000);
    return () => clearInterval(interval);
  }, [packStatus?.monitoringStatus]);

  useEffect(() => {
    if (searchParams.get('action') !== 'rescan') return;
    if (!packStatus?.activated || refreshing) return;
    const repo = searchParams.get('repo') ?? packStatus.repo;
    if (!repo) return;
    toast.info(`Re-scanning ${repo}...`);
    handleRefresh();
    const params = new URLSearchParams(searchParams.toString());
    params.delete('action');
    params.delete('repo');
    const qs = params.toString();
    router.replace(`${window.location.pathname}${qs ? `?${qs}` : ''}`, { scroll: false });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, packStatus?.activated]);

  useAutoRecoveryToast({
    wasAbandoned: scanWasAbandoned,
    abandonReason: scanAbandonReason,
    operation: 'scan',
    onRetry: () => handleRefresh(),
  });

  const loadData = async () => {
    try {
      const status = (await apiClient.getPrHealthStatus()) as PackStatus;
      setPackStatus(status);

      if (status.activated && status.repo) {
        try {
          const scanStatus = await apiClient.getPrScanStatus();
          if (scanStatus.status === 'running') {
            setScanInProgress(true);
            if (scanStatus.startedAt) setScanStartedAt(scanStatus.startedAt);
            if (scanStatus.ttlExpiresAt) setScanTtlExpiresAt(scanStatus.ttlExpiresAt);
          } else if (scanStatus.status === 'abandoned') {
            setScanWasAbandoned(true);
            setScanAbandonReason(scanStatus.abandonReason ?? null);
          } else if (scanStatus.status === 'completed' && scanStatus.result?.partial) {
            setScanPartial(true);
            setScanScannedCount(scanStatus.result.totalPrs);
            setScanTotalCount(scanStatus.result.totalPrs);
          }
        } catch { /* ignore */ }
        try {
          const [score, activeFindingsRes, snoozedRes] = await Promise.all([
            apiClient.getPrHealthScore(status.repo) as Promise<HealthScore>,
            apiClient.getPrHealthFindings(status.repo, { limit: FINDINGS_PAGE_SIZE, offset: 0 }),
            apiClient.getSnoozedFindings().catch(() => ({ data: [] as Finding[], total: 0 })),
          ]);
          setHealthScore(score);
          setFindings(activeFindingsRes.data);
          setFindingsTotal(activeFindingsRes.total);
          setFindingsOffset(activeFindingsRes.data.length);
          setSnoozedFindings(snoozedRes.data);
          setSnoozedTotal(snoozedRes.total);
          setConnectionError(null);
        } catch (e) {
          const msg = (e as Error).message ?? '';
          if (msg.includes('token expired') || msg.includes('401')) {
            setConnectionError('GitHub connection lost. Please reconnect in Integrations.');
          }
        }
      }
    } catch {
      // If status fails, show discovery
    } finally {
      setLoading(false);
    }
  };

  const handleRefresh = async () => {
    if (!packStatus?.repo || refreshing) return;
    setRefreshing(true);
    setScanPartial(false);
    pollCancelledRef.current = false;
    let pollCount = 0;
    const MAX_POLLS = 45;
    try {
      await apiClient.startPrScan(packStatus.repo);
      const pollUntilDone = async () => {
        if (pollCancelledRef.current) return;
        pollCount++;
        try {
          const status = await apiClient.getPrScanStatus();
          if (pollCancelledRef.current) return;
          if (status.status === 'running' && pollCount < MAX_POLLS) {
            pollTimeoutRef.current = setTimeout(pollUntilDone, 2000);
            return;
          }
          if (status.status === 'running' && pollCount >= MAX_POLLS) {
            setScanPartial(true);
            toast.info('Scan is taking longer than expected. Results may be incomplete.');
          }
          const [score, activeFindingsRes, snoozedRes] = await Promise.all([
            apiClient.getPrHealthScore(packStatus.repo!) as Promise<HealthScore>,
            apiClient.getPrHealthFindings(packStatus.repo!, { limit: FINDINGS_PAGE_SIZE, offset: 0 }),
            apiClient.getSnoozedFindings().catch(() => ({ data: [] as Finding[], total: 0 })),
          ]);
          if (pollCancelledRef.current) return;
          setHealthScore(score);
          setFindings(activeFindingsRes.data);
          setFindingsTotal(activeFindingsRes.total);
          setFindingsOffset(activeFindingsRes.data.length);
          setSnoozedFindings(snoozedRes.data);
          setSnoozedTotal(snoozedRes.total);
          setScanInProgress(false);
        } catch {
          if (pollCancelledRef.current) return;
          if (pollCount < 3) {
            pollTimeoutRef.current = setTimeout(pollUntilDone, 2000);
            return;
          }
        }
        if (!pollCancelledRef.current) setRefreshing(false);
      };
      pollUntilDone();
    } catch {
      setRefreshing(false);
    }
  };

  const handleSnooze = async (findingId: string, days = 3) => {
    if (pendingIds.has(findingId)) return;
    const finding = findings.find((f) => f.id === findingId);
    setPendingIds((prev) => new Set(prev).add(findingId));
    try {
      await apiClient.snoozeFinding(findingId, days);
      setFindings((prev) => prev.filter((f) => f.id !== findingId));
      setFindingsTotal((prev) => Math.max(0, prev - 1));
      setSnoozedTotal((prev) => prev + 1);
      const until = new Date(Date.now() + days * 86400000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      toast.success(finding ? `PR #${finding.prNumber} snoozed until ${until}. It won't come back until then.` : `Snoozed until ${until}. It won't come back until then.`);
    } catch (e) {
      showErrorToast(e, {
        onRetry: () => handleSnooze(findingId, days),
      });
    } finally {
      setPendingIds((prev) => { const next = new Set(prev); next.delete(findingId); return next; });
    }
  };

  const handleDismiss = async (findingId: string) => {
    if (pendingIds.has(findingId)) return;
    const finding = findings.find((f) => f.id === findingId);
    setPendingIds((prev) => new Set(prev).add(findingId));
    try {
      await apiClient.dismissFinding(findingId);
      setFindings((prev) => prev.filter((f) => f.id !== findingId));
      setFindingsTotal((prev) => Math.max(0, prev - 1));
      toast.success(finding ? `PR #${finding.prNumber} dismissed` : 'Finding dismissed');
    } catch (e) {
      showErrorToast(e, {
        onRetry: () => handleDismiss(findingId),
      });
    } finally {
      setPendingIds((prev) => { const next = new Set(prev); next.delete(findingId); return next; });
    }
  };

  const handleWake = async (findingId: string) => {
    if (pendingIds.has(findingId)) return;
    const woken = snoozedFindings.find((f) => f.id === findingId);
    setPendingIds((prev) => new Set(prev).add(findingId));
    try {
      await apiClient.wakeFinding(findingId);
      setSnoozedFindings((prev) => prev.filter((f) => f.id !== findingId));
      setSnoozedTotal((prev) => Math.max(0, prev - 1));
      if (woken) {
        setFindings((prev) => [...prev, { ...woken, status: 'active', snoozedUntil: null }]);
        setFindingsTotal((prev) => prev + 1);
      }
      toast.success('Moved back to active alerts');
    } catch (e) {
      showErrorToast(e, { onRetry: () => handleWake(findingId) });
    } finally {
      setPendingIds((prev) => { const next = new Set(prev); next.delete(findingId); return next; });
    }
  };

  async function handleSwitchComplete() {
    try {
      const newStatus = (await apiClient.getPrHealthStatus()) as PackStatus;
      setPackStatus(newStatus);
      if (newStatus.activated && newStatus.repo) {
        setSwitchedRepo(newStatus.repo);
        setTimeout(() => setSwitchedRepo(null), 4000);
        const [newScore, newFindingsRes, snoozedRes] = await Promise.all([
          apiClient.getPrHealthScore(newStatus.repo) as Promise<HealthScore>,
          apiClient.getPrHealthFindings(newStatus.repo, { limit: FINDINGS_PAGE_SIZE, offset: 0 }),
          apiClient.getSnoozedFindings().catch(() => ({ data: [] as Finding[], total: 0 })),
        ]);
        setHealthScore(newScore);
        setFindings(newFindingsRes.data);
        setFindingsTotal(newFindingsRes.total);
        setFindingsOffset(newFindingsRes.data.length);
        setSnoozedFindings(snoozedRes.data);
        setSnoozedTotal(snoozedRes.total);
      } else {
        setHealthScore(null);
        setFindings([]);
        setFindingsTotal(0);
        setFindingsOffset(0);
        setSnoozedFindings([]);
        setSnoozedTotal(0);
      }
    } catch {
      // Switch succeeded but dashboard refresh failed — data will refresh on next page load
    }
  }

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

  // Not activated → show pack discovery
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
              <Button
                size="lg"
                className="w-full"
                onClick={() => router.push('/pr-health/onboarding')}
              >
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

  // Activated → show dashboard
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

      {/* Header */}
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
          {healthScore?.scannedAt && (() => {
            const isStaleData = packStatus?.monitoringStatus === 'broken'
              && (Date.now() - new Date(healthScore.scannedAt).getTime()) > 24 * 60 * 60 * 1000;
            return (
              <div className="flex items-center gap-1.5 text-2xs text-content-tertiary">
                <span className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  isStaleData ? 'bg-warning animate-pulse' : 'bg-success animate-pulse'
                )} />
                <span className={isStaleData ? 'text-warning' : undefined}>
                  Last scanned: {formatRelativeTime(healthScore.scannedAt)}
                </span>
              </div>
            );
          })()}
          <PeriodToggle value={period} onChange={setPeriod} />
          <NotificationBell
            findings={findings}
            onSnooze={canManagePacks ? handleSnooze : undefined}
            onDismiss={canManagePacks ? handleDismiss : undefined}
            pendingIds={pendingIds}
          />
          <IconButton
            icon={<RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />}
            label={!canManagePacks ? 'Admin or owner role required to refresh' : 'Refresh scan'}
            variant="ghost"
            onClick={handleRefresh}
            disabled={refreshing || !canManagePacks}
            className={!canManagePacks ? 'opacity-50 cursor-not-allowed' : undefined}
          />
          <IconButton
            icon={<Settings className="h-3.5 w-3.5" />}
            label="PR Health settings"
            variant="ghost"
            onClick={() => router.push('/dashboard/pr-health/settings')}
          />
        </div>
      </div>

      {/* Connection Error Banner */}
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

      {/* Monitoring Degraded Banner */}
      {packStatus?.monitoringStatus === 'broken' && (
        <DegradedTimeline
          degradedAt={packStatus.degradedAt}
          degradedReason={packStatus.degradedReason}
          recoveryAttempts={packStatus.recoveryAttempts}
          lastRecoveryAt={packStatus.lastRecoveryAt}
          onReactivate={canManagePacks ? () => router.push('/pr-health/onboarding?recover=true') : undefined}
        />
      )}

      {/* Recovery Success Banner */}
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

      {/* Scan In-Progress Banner */}
      {scanInProgress && (
        <div className="space-y-2">
          <div className={cn(
            "flex items-center gap-2 rounded-xl bg-accent/5 border border-accent/10 px-4 py-2",
            scanStalled && "border-amber-500/20 bg-amber-500/5 animate-pulse"
          )}>
            <RefreshCw className={cn("h-3.5 w-3.5 text-accent animate-spin", scanStalled && "text-amber-400")} />
            <span className="text-sm text-content-secondary">
              Scan in progress
              {scanStartedAt && ` — started ${formatRelativeTime(scanStartedAt)}`}
            </span>
            {scanTtlExpiresAt && (
              <span className="ml-auto text-2xs text-content-tertiary truncate">
                Auto-stops in {formatDuration(Math.max(0, new Date(scanTtlExpiresAt).getTime() - Date.now()))}
              </span>
            )}
          </div>

          {scanStalled && scanStartedAt && (
            <OperationStuckWarning
              operation="scan"
              startedAt={scanStartedAt}
              ttlExpiresAt={scanTtlExpiresAt}
              onForceCancel={async () => {
                await apiClient.forceCancelScan();
                setScanInProgress(false);
                setScanStalled(false);
                setScanStartedAt(null);
                setScanTtlExpiresAt(null);
              }}
              onKeepWaiting={() => setScanStalled(false)}
            />
          )}
        </div>
      )}

      {/* Stale Data Banner (>24h since last scan) */}
      {!scanInProgress && healthScore?.scannedAt && (Date.now() - new Date(healthScore.scannedAt).getTime()) > 24 * 60 * 60 * 1000 && (
        <motion.div
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center gap-2 px-3 py-2 rounded-lg bg-warning/5 border border-warning/10"
        >
          <AlertTriangle className="w-3.5 h-3.5 text-warning shrink-0" />
          <span className="text-xs text-content-secondary">Your health score may be outdated</span>
          <button
            onClick={handleRefresh}
            disabled={refreshing || !canManagePacks}
            className="text-xs text-accent hover:text-accent/80 font-medium ml-auto disabled:opacity-50"
          >
            Refresh now
          </button>
        </motion.div>
      )}

      {/* Switch Success Banner */}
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

      {/* Stat Cards */}
      {healthScore && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-xl border border-edge bg-surface-secondary p-5 flex flex-col items-center justify-center">
            <HealthScoreGauge
              score={healthScore.score}
              size="md"
              scanPartial={scanPartial}
              scannedCount={scanScannedCount}
              totalCount={scanTotalCount}
              onRescan={handleRefresh}
              scanInProgress={scanInProgress}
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
              const stalePrs = findings.filter((f) => f.rule === 'stale_pr');
              if (stalePrs.length === 0) return '—';
              const avg = Math.round(stalePrs.reduce((sum, f) => sum + (f.value ?? 0), 0) / stalePrs.length);
              return `${avg}d`;
            })()}
            inverted
          />
        </div>
      )}

      {/* Active Alerts */}
      <div className="rounded-xl border border-edge bg-surface-secondary p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-medium uppercase tracking-wider text-content-tertiary">
            Active Alerts
          </h2>
          <span className="text-xs text-content-tertiary">
            {findingsTotal > findings.length
              ? <>Showing {findings.length} of <BoundedCount count={findingsTotal} limit={500} noun="findings" /></>
              : <><BoundedCount count={findingsTotal} limit={500} noun="findings" /> total</>}
            {findingsTotal >= 500 && !exactCount && (
              <button
                className="text-2xs text-accent hover:text-accent-muted transition-colors ml-1"
                disabled={loadingExactCount}
                onClick={async () => {
                  setLoadingExactCount(true);
                  try {
                    const res = await apiClient.getPrHealthFindingsCount(packStatus!.repo!);
                    setExactCount(res.count);
                  } finally {
                    setLoadingExactCount(false);
                  }
                }}
              >
                {loadingExactCount ? 'Counting...' : 'Load exact count'}
              </button>
            )}
            {exactCount !== null && (
              <span className="text-xs text-content-tertiary ml-1">({exactCount.toLocaleString()} total)</span>
            )}
          </span>
        </div>

        {findings.length === 0 ? (
          <div className="text-center py-8">
            <ShieldCheck className="h-8 w-8 text-success mx-auto mb-2" />
            <p className="text-sm text-content-secondary">
              {snoozedTotal > 0 ? 'No active alerts right now' : 'No open PRs — your repo is healthy!'}
            </p>
            <p className="text-xs text-content-tertiary">
              {snoozedTotal > 0
                ? `${snoozedTotal} finding${snoozedTotal > 1 ? 's' : ''} snoozed`
                : "We'll notify you when a new PR needs attention."}
            </p>
          </div>
        ) : (
          <>
            <div className="space-y-0.5">
              {findings.map((f, i) => (
                <AlertCard
                  key={f.id ?? `${f.prNumber}-${f.rule}`}
                  finding={f}
                  index={i}
                  onSnooze={canManagePacks ? handleSnooze : undefined}
                  onDismiss={canManagePacks ? handleDismiss : undefined}
                  pending={pendingIds.has(f.id ?? '')}
                />
              ))}
            </div>
            {findings.length < findingsTotal && (
              <div className="flex justify-center mt-4">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={loadingMore}
                  onClick={async () => {
                    if (!packStatus?.repo) return;
                    setLoadingMore(true);
                    try {
                      const res = await apiClient.getPrHealthFindings(packStatus.repo, {
                        limit: FINDINGS_PAGE_SIZE,
                        offset: findingsOffset,
                      });
                      setFindings((prev) => [...prev, ...res.data]);
                      setFindingsOffset((prev) => prev + res.data.length);
                      setFindingsTotal(res.total);
                    } catch (e) {
                      showErrorToast(e);
                    } finally {
                      setLoadingMore(false);
                    }
                  }}
                >
                  {loadingMore
                    ? 'Loading...'
                    : findingsTotal >= 500
                      ? 'Show more'
                      : `Show more (${findingsTotal - findings.length} remaining)`}
                </Button>
              </div>
            )}
          </>
        )}

        {snoozedTotal > 0 && (
          <div className="mt-4">
            <button
              onClick={() => {
                const next = !showSnoozed;
                setShowSnoozed(next);
                localStorage.setItem('tinyops-show-snoozed', String(next));
              }}
              aria-expanded={showSnoozed}
              className="flex items-center gap-2 text-sm text-content-secondary hover:text-content-primary transition-colors"
            >
              <Moon className="h-3.5 w-3.5" />
              <span>{snoozedTotal} snoozed</span>
              <ChevronDown className={cn('h-3 w-3 transition-transform', showSnoozed && 'rotate-180')} />
            </button>
            <AnimatePresence>
              {showSnoozed && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="mt-3 space-y-0.5 overflow-hidden"
                >
                  {snoozedFindings.map((f, i) => (
                    <AlertCard
                      key={f.id}
                      finding={f}
                      index={i}
                      onWake={canManagePacks ? handleWake : undefined}
                      pending={pendingIds.has(f.id ?? '')}
                      snoozed
                    />
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </div>

      {/* Bottom Row: Sparkline + Rule Activity */}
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

      {/* Cross-repo hint */}
      {packStatus?.repo && (
        <p className="text-xs text-content-tertiary">
          Monitoring {packStatus.repo}.{' '}
          <Link href="/integrations" className="text-accent hover:text-accent-muted transition-colors">
            Connect another repo
          </Link>{' '}
          to compare health across projects.
        </p>
      )}

      {/* PLG Growth Hooks */}
      <UpgradeBanner activatedAt={packStatus.activatedAt} repo={packStatus.repo} onUpgradeClick={() => setShowUpgradeModal(true)} />
      <TeamInvitePrompt activatedAt={packStatus.activatedAt} findings={findings} />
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

