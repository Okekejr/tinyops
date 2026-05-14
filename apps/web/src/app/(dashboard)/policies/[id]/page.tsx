'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  ArrowLeft, ArrowUpRight, Trash2, Check, X, Clock, AlertCircle,
  AlertTriangle, PauseCircle, RefreshCw, ShieldOff, Play, TrendingUp, TrendingDown,
} from 'lucide-react';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import { Tooltip } from '@/components/ui/tooltip';
import { PermissionGate } from '@/components/ui/permission-gate';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { EnforcementBadge } from '@/components/ui/enforcement-badge';
import { StatCard } from '@/components/dashboard/stat-card';
import { Tabs } from '@/components/ui/tabs';
import { PageTransition } from '@/components/ui/motion';
import { Skeleton } from '@/components/ui/skeleton';
import { ConnectionBanner } from '@/components/policies/connection-banner';
import { ConditionSyntax } from '@/components/policies/condition-syntax';
import { PolicyDiff } from '@/components/policies/policy-diff';
import { ClauseBuilder } from '@/components/policy-builder/clause-builder';
import { EnforcementPicker } from '@/components/policy-builder/enforcement-picker';
import { ScopePicker } from '@/components/policy-builder/scope-picker';
import { apiClient } from '@/lib/api-client';
import { ENFORCEMENT_LABELS } from '@/lib/policy-labels';
import { usePermissions } from '@/hooks/use-permissions';
import { useSession } from 'next-auth/react';
import { OverrideList } from '@/components/policies/override-list';
import { CoverageGapsTab } from '@/components/policies/coverage-gaps-tab';
import { cn } from '@/lib/utils';
import { formatRelative } from '@/lib/format-time';
import { formatErrorForUser } from '@/lib/format-error';
import { computeHealth, needsAttention } from '@/lib/policy-health';
import { SimulationPanel } from '@/components/policies/simulation-panel';
import { PromotionProgress } from '@/components/policies/promotion-progress';
import { EvaluationTimeline } from '@/components/policies/evaluation-timeline';
import type { Policy, PolicyEvaluation, PolicyConditionGroup, PromotionProgress as PromotionProgressType } from '@tinyops/shared';

type PolicyDetail = Policy & { readyToPromote: boolean; promotionProgress: PromotionProgressType | null };

function EvaluationRow({ evaluation, isSubBlockLevel }: { evaluation: PolicyEvaluation; isSubBlockLevel: boolean }) {
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);
  const isError = evaluation.status === 'error' || evaluation.status === 'timeout' || evaluation.status === 'validation_error';
  const isValidationError = evaluation.status === 'validation_error';
  const isSkipped = evaluation.status === 'circuit_breaker_skip';
  const isNormal = evaluation.status === 'evaluated';
  const wouldBlock = isSubBlockLevel && !evaluation.passed && isNormal;
  const hasUnavailableData = evaluation.conditionResults?.some((r) => r.dataUnavailable);
  const unavailableCount = evaluation.conditionResults?.filter((r) => r.dataUnavailable).length ?? 0;
  const totalConditions = evaluation.conditionResults?.length ?? 0;

  const statusIcon = (() => {
    if (isValidationError) return <AlertCircle className="h-3.5 w-3.5 text-danger" />;
    if (isError) return <AlertCircle className="h-3.5 w-3.5 text-warning" />;
    if (isSkipped) return <PauseCircle className="h-3.5 w-3.5 text-content-tertiary" />;
    if (evaluation.passed) return <Check className="h-3.5 w-3.5 text-success" />;
    return <X className="h-3.5 w-3.5 text-danger" />;
  })();

  const borderClass = (() => {
    if (isValidationError) return 'border-danger/30';
    if (isError) return 'border-warning/30';
    if (isSkipped) return 'border-edge';
    if (!evaluation.passed) return 'border-danger/30';
    return 'border-edge';
  })();

  const handleClick = () => {
    if (isError) {
      setExpanded(!expanded);
    } else if (isNormal) {
      router.push(`/violations/${evaluation.id}`);
    }
  };

  return (
    <div id={`eval-${evaluation.id}`}>
      <div
        role={isError ? 'button' : 'listitem'}
        onClick={handleClick}
        className={cn(
          'flex items-center gap-3 rounded-lg border px-4 py-3 transition-colors',
          isNormal && 'hover:bg-surface-secondary/50 cursor-pointer',
          isError && 'cursor-pointer hover:bg-warning/5',
          borderClass,
          isSkipped && 'opacity-60',
        )}
        aria-expanded={isError ? expanded : undefined}
        aria-controls={isError ? `eval-detail-${evaluation.id}` : undefined}
      >
        {statusIcon}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-content-primary">{evaluation.repo}</span>
            <span className="text-2xs text-content-tertiary">#{evaluation.prNumber}</span>
            {isValidationError && <Badge variant="danger">validation failed</Badge>}
            {isError && !isValidationError && <Badge variant="warning">error</Badge>}
            {isSkipped && <Badge variant="default">skipped</Badge>}
            {wouldBlock && (
              <span className="text-2xs font-medium text-warning bg-warning/10 rounded-full px-1.5 py-0.5">
                would block
              </span>
            )}
            {hasUnavailableData && isNormal && (
              <span
                className="text-2xs font-medium text-warning bg-warning/10 rounded-full px-1.5 py-0.5 inline-flex items-center gap-1"
                title={`${unavailableCount} check${unavailableCount > 1 ? 's' : ''} could not verify data and were auto-passed. If this persists, check your connections on the Integrations page.`}
                aria-label={`${unavailableCount} of ${totalConditions} checks skipped due to unavailable data`}
              >
                <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                {unavailableCount} of {totalConditions} skipped
              </span>
            )}
          </div>
          {evaluation.errorMessage && !expanded && (
            <p className="text-2xs text-warning/80 font-mono truncate mt-0.5">
              {evaluation.errorMessage}
            </p>
          )}
          {evaluation.violationMessage && isNormal && (
            <p className="text-2xs text-content-tertiary truncate mt-0.5">{evaluation.violationMessage}</p>
          )}
        </div>
        <code className="text-2xs text-content-tertiary font-mono hidden sm:block">{evaluation.sha.slice(0, 7)}</code>
        {evaluation.statusPosted === 'skipped' && (
          <Badge variant="warning">skipped</Badge>
        )}
        {isNormal && evaluation.statusPosted !== 'skipped' && (
          <Badge variant={evaluation.statusPosted === 'failure' ? 'danger' : 'success'}>
            {evaluation.statusPosted}
          </Badge>
        )}
        {isError && !isValidationError && <Badge variant="warning">auto-passed</Badge>}
        <span className="text-2xs text-content-tertiary whitespace-nowrap">{formatRelative(evaluation.evaluatedAt)}</span>
      </div>

      {expanded && isError && (
        <div
          id={`eval-detail-${evaluation.id}`}
          role="region"
          aria-label={`Error details for evaluation`}
          className="ml-6 mt-1 rounded-lg border border-warning/20 bg-warning/5 p-3 space-y-2"
        >
          {evaluation.errorMessage && (
            <div>
              <p className="text-2xs text-content-tertiary uppercase tracking-wide">Error</p>
              <p className="text-xs font-mono text-warning mt-0.5">{evaluation.errorMessage}</p>
            </div>
          )}
          {evaluation.durationMs != null && (
            <div>
              <p className="text-2xs text-content-tertiary uppercase tracking-wide">Duration</p>
              <p className="text-xs text-content-secondary mt-0.5">{evaluation.durationMs}ms</p>
            </div>
          )}
          <div>
            <p className="text-2xs text-content-tertiary uppercase tracking-wide">Suggested action</p>
            <p className="text-xs text-content-secondary mt-0.5">
              {evaluation.status === 'validation_error'
                ? 'Policy conditions are misconfigured or corrupted. Edit the policy and re-save to fix. If this persists, contact support.'
                : evaluation.status === 'timeout'
                  ? 'This policy took too long. Consider simplifying conditions or check integration response times.'
                  : 'Check your GitHub connection on the Integrations page.'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

export default function PolicyDetailPage() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const id = params.id as string;

  const { canApprove, canRetryEvaluation, canPromotePolicy } = usePermissions();
  const { data: session } = useSession();
  const currentUserId = (session as { user?: { id?: string } })?.user?.id;

  const [policy, setPolicy] = useState<PolicyDetail | null>(null);
  const [evaluations, setEvaluations] = useState<PolicyEvaluation[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState(searchParams.get('tab') ?? 'overview');
  const [deleting, setDeleting] = useState(false);
  const [promoting, setPromoting] = useState(false);
  const [lastModified, setLastModified] = useState<string | null>(null);
  const [dryRunning, setDryRunning] = useState(false);
  const [dryRunResults, setDryRunResults] = useState<Awaited<ReturnType<typeof apiClient.testEvaluatePolicy>> | null>(null);
  const [dryRunStale, setDryRunStale] = useState(false);
  const [showSimulation, setShowSimulation] = useState(false);
  const [prState, setPrState] = useState<'open' | 'merged'>('open');
  const currentRequestRef = useRef(0);
  const dryRunRequestRef = useRef(0);
  const mountedRef = useRef(true);
  const [knownRepos, setKnownRepos] = useState<string[]>([]);
  const [reposFetchFailed, setReposFetchFailed] = useState(false);
  const [showStaleConfirm, setShowStaleConfirm] = useState(false);
  const pendingStaleSaveRef = useRef<(() => void) | null>(null);

  // Edit mode state (6.2b)
  const [editing, setEditing] = useState(false);
  const [editLogic, setEditLogic] = useState<'and' | 'or'>('and');
  const [editConditions, setEditConditions] = useState<Array<{ provider: string; check: string; operator: string; value: string }>>([]);
  const [editEnforcement, setEditEnforcement] = useState('advisory');
  const [editMessage, setEditMessage] = useState('');
  const [editRepos, setEditRepos] = useState<string[]>([]);
  const [editDataUnavailableBehavior, setEditDataUnavailableBehavior] = useState<'fail_closed' | 'skip' | 'fail_open'>('fail_open');
  const [saving, setSaving] = useState(false);
  const [showDiff, setShowDiff] = useState(false);

  // Promotion preview state (6.4)
  const [showPromotionPreview, setShowPromotionPreview] = useState(false);
  const [promotionDismissed, setPromotionDismissed] = useState(false);

  // Keyboard shortcuts (Phase 7.3)
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable) return;

      if (e.key === 'E' && e.shiftKey) { e.preventDefault(); startEditing(); }
      if (e.key === 'D' && e.shiftKey) { e.preventDefault(); handleToggle(); }
      if (e.key === 't' && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
        e.preventDefault();
        if (showSimulation && !dryRunning) { setShowSimulation(false); } else { handleDryRun(); }
      }
      if (e.key >= '1' && e.key <= '4' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        const tabs = ['overview', 'evaluations', 'overrides', 'settings'];
        setActiveTab(tabs[parseInt(e.key) - 1]);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [policy, showSimulation, dryRunning]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const [recentFailures, setRecentFailures] = useState<PolicyEvaluation[]>([]);

  const health = useMemo(() => policy ? computeHealth(policy) : null, [policy]);

  const isSubBlockLevel = policy?.enforcementLevel === 'advisory' || policy?.enforcementLevel === 'warn';

  const summary = useMemo(() => {
    const counts = { passed: 0, failed: 0, errors: 0, skipped: 0 };
    for (const e of evaluations) {
      if (e.status === 'evaluated') { e.passed ? counts.passed++ : counts.failed++; }
      else if (e.status === 'error' || e.status === 'timeout') counts.errors++;
      else if (e.status === 'circuit_breaker_skip') counts.skipped++;
    }
    return counts;
  }, [evaluations]);

  const wouldHaveBlockedCount = isSubBlockLevel
    ? evaluations.filter((e) => e.status === 'evaluated' && !e.passed).length
    : 0;

  useEffect(() => {
    Promise.all([
      apiClient.getPolicy(id),
      apiClient.getPolicyEvaluations(id),
    ]).then(([p, e]) => {
      setPolicy(p as PolicyDetail);
      setEvaluations(e);
      setLastModified(p.updatedAt);
      setLoading(false);
    }).catch((e) => {
      setLoadError(formatErrorForUser(e));
      setLoading(false);
    });

    apiClient.getGitHubRepos({ perPage: 100 })
      .then((res) => setKnownRepos(res.repos.map((r) => r.fullName)))
      .catch(() => setReposFetchFailed(true));
  }, [id]);

  const checkStaleness = async (onProceed?: () => void): Promise<boolean> => {
    try {
      const fresh = await apiClient.getPolicy(id);
      if (!mountedRef.current) return false;
      if (lastModified && fresh.updatedAt !== lastModified) {
        if (onProceed) {
          pendingStaleSaveRef.current = onProceed;
          setShowStaleConfirm(true);
        }
        setPolicy(fresh as PolicyDetail);
        setLastModified(fresh.updatedAt);
        return false;
      }
      return true;
    } catch {
      return true;
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await apiClient.deletePolicy(id);
      router.push('/policies');
    } catch (e) {
      showErrorToast(e);
      setDeleting(false);
    }
  };

  const handlePromote = async () => {
    if (!await checkStaleness()) return;
    setPromoting(true);
    try {
      await apiClient.promotePolicy(id);
      const fresh = await apiClient.getPolicy(id);
      setPolicy(fresh as PolicyDetail);
      setLastModified(fresh.updatedAt);
      setShowPromotionPreview(false);
    } catch (e) {
      showErrorToast(e);
    } finally {
      setPromoting(false);
    }
  };

  const handleToggle = async () => {
    if (!policy) return;
    if (!await checkStaleness()) return;
    const wasActive = policy.isActive;
    setPolicy((prev) => prev ? { ...prev, isActive: !prev.isActive } as PolicyDetail : prev);
    try {
      wasActive
        ? await apiClient.deactivatePolicy(id)
        : await apiClient.activatePolicy(id);
      const fresh = await apiClient.getPolicy(id);
      setPolicy(fresh as PolicyDetail);
      setLastModified(fresh.updatedAt);
    } catch (e) {
      setPolicy((prev) => prev ? { ...prev, isActive: wasActive } as PolicyDetail : prev);
      showErrorToast(e);
    }
  };

  const handleResetCircuitBreaker = async () => {
    try {
      await apiClient.resetCircuitBreaker(id);
      const updated = await apiClient.getPolicy(id);
      setPolicy(updated as PolicyDetail);
      setLastModified(updated.updatedAt);
      toast.success('Policy resumed. If errors continue, check your integration connection.');
    } catch (e) {
      showErrorToast(e);
    }
  };

  const startEditing = () => {
    if (!policy) return;
    const conditions = policy.conditions as unknown as PolicyConditionGroup;
    setEditLogic(conditions.logic);
    setEditConditions(conditions.conditions.map((c) => ({
      provider: c.provider, check: c.check, operator: c.operator, value: String(c.value ?? ''),
    })));
    setEditEnforcement(policy.enforcementLevel);
    setEditMessage(policy.message ?? '');
    setEditRepos([...(policy.repos as string[])]);
    setEditDataUnavailableBehavior(conditions.dataUnavailableBehavior ?? 'fail_open');
    setEditing(true);
    setShowDiff(false);
  };

  const cancelEditing = () => {
    setEditing(false);
    setShowDiff(false);
  };

  const performSaveEdit = async () => {
    if (!policy) return;
    setSaving(true);
    try {
      const updated = await apiClient.updatePolicy(policy.id, {
        enforcementLevel: editEnforcement,
        conditions: {
          logic: editLogic,
          conditions: editConditions
            .filter((c) => c.provider && c.check && c.operator)
            .map((c) => ({
              provider: c.provider, check: c.check, operator: c.operator,
              ...(c.value ? { value: isNaN(Number(c.value)) ? c.value : Number(c.value) } : {}),
            })),
          dataUnavailableBehavior: editDataUnavailableBehavior,
        },
        repos: editRepos,
        message: editMessage || undefined,
      });
      const fresh = await apiClient.getPolicy(id);
      setPolicy(fresh as PolicyDetail);
      setLastModified(fresh.updatedAt);
      setEditing(false);
      setShowDiff(false);
      if (dryRunResults) {
        setDryRunStale(true);
      }
      toast.success('Policy updated. Simulate again to verify your changes.', {
        duration: 8000,
        action: { label: 'Simulate', onClick: () => handleDryRun() },
      });
    } catch (e) {
      showErrorToast(e);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!policy) return;
    if (!await checkStaleness(() => performSaveEdit())) return;
    performSaveEdit();
  };

  const handlePromoteClick = () => {
    const failures = evaluations.filter((e) => e.status === 'evaluated' && !e.passed);
    setRecentFailures(failures.slice(0, 5));
    setShowPromotionPreview(true);
  };

  const handleDryRun = async (stateOverride?: 'open' | 'merged') => {
    if (dryRunning) return;
    setShowSimulation(true);
    setDryRunning(true);
    setDryRunResults(null);
    setDryRunStale(false);
    const requestId = ++dryRunRequestRef.current;
    try {
      const result = await apiClient.testEvaluatePolicy(id, 10, stateOverride ?? prState);
      if (dryRunRequestRef.current !== requestId || !mountedRef.current) return;
      setDryRunResults(result);
    } catch {
      // Panel shows inline error state with retry + integrations link
    } finally {
      if (dryRunRequestRef.current === requestId && mountedRef.current) setDryRunning(false);
    }
  };

  const handlePrStateChange = async (newState: 'open' | 'merged') => {
    setPrState(newState);
    setDryRunResults(null);
    setDryRunning(true);
    const requestId = ++currentRequestRef.current;
    try {
      const result = await apiClient.testEvaluatePolicy(id, 10, newState);
      if (currentRequestRef.current !== requestId || !mountedRef.current) return;
      setDryRunResults(result);
    } catch {
      // Panel shows inline error state
    } finally {
      if (currentRequestRef.current === requestId && mountedRef.current) setDryRunning(false);
    }
  };

  const errorTrending = useMemo(() => {
    const recentErrors = evaluations.filter(
      (e) => (e.status === 'error' || e.status === 'timeout') &&
        new Date(e.evaluatedAt).getTime() > Date.now() - 3_600_000,
    ).length;
    const olderErrors = evaluations.filter(
      (e) => (e.status === 'error' || e.status === 'timeout') &&
        new Date(e.evaluatedAt).getTime() <= Date.now() - 3_600_000 &&
        new Date(e.evaluatedAt).getTime() > Date.now() - 7_200_000,
    ).length;
    if (recentErrors + olderErrors < 3) return null;
    if (recentErrors > olderErrors) return 'up' as const;
    if (recentErrors < olderErrors) return 'down' as const;
    return null;
  }, [evaluations]);

  if (loading) {
    return (
      <PageTransition>
        <div className="w-full space-y-4">
          <Skeleton className="h-10 w-1/2 rounded-lg" />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-[64px] rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-[200px] rounded-xl" />
        </div>
      </PageTransition>
    );
  }

  if (loadError && !policy) {
    return (
      <PageTransition>
        <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-danger/10">
            <AlertTriangle className="h-6 w-6 text-danger" />
          </div>
          <p className="text-sm text-content-secondary">{loadError}</p>
          <Button variant="secondary" size="sm" onClick={() => window.location.reload()}>
            <RefreshCw className="h-3.5 w-3.5" /> Retry
          </Button>
        </div>
      </PageTransition>
    );
  }

  if (!policy) {
    return (
      <PageTransition>
        <div className="w-full text-center py-20">
          <p className="text-sm text-content-tertiary">Policy not found</p>
        </div>
      </PageTransition>
    );
  }

  const complianceRate = policy.evaluationCount > 0
    ? Math.round((policy.passCount / policy.evaluationCount) * 100)
    : null;
  const errorRate = (policy.evaluationCount + (policy.errorCount ?? 0)) > 0
    ? ((policy.errorCount ?? 0) / (policy.evaluationCount + (policy.errorCount ?? 0)) * 100).toFixed(1)
    : '0';
  const conditions = policy.conditions as unknown as PolicyConditionGroup;
  const repos = policy.repos as string[];
  const repoSummary = repos.length === 0 ? 'All repos' : `${repos.length} repo${repos.length === 1 ? '' : 's'}`;

  return (
    <PageTransition>
      <div className="w-full">
        <ConnectionBanner className="mb-4" />

        {/* Sticky Identity Header */}
        <div className="sticky top-14 z-10 bg-surface-primary/80 backdrop-blur-md border-b border-edge pb-4 mb-6 -mx-8 px-8 pt-2 md:mx-0 md:px-0 md:rounded-none">
          <div className="flex items-center gap-3">
            <Link href="/policies">
              <button className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-surface-tertiary transition-colors">
                <ArrowLeft className="h-4 w-4 text-content-tertiary" />
              </button>
            </Link>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-semibold text-content-primary tracking-tight truncate">{policy.name}</h1>
                <EnforcementBadge level={policy.enforcementLevel} />
              </div>
              <p className="text-2xs text-content-tertiary mt-0.5">
                {policy.type === 'pr' ? 'PR' : policy.type} policy · {repoSummary} · Created {formatRelative(policy.createdAt)}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Tooltip content="Re-run policy checks on open PRs">
                <Button variant="secondary" size="sm" onClick={async () => {
                  try {
                    const res = await apiClient.reEvaluatePolicies();
                    toast.success(`Re-check queued for ${res.queued} PR${res.queued !== 1 ? 's' : ''}.`);
                  } catch { toast.error('Failed to queue re-check.'); }
                }}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  Re-check
                </Button>
              </Tooltip>
              <Tooltip content="Test this policy against recent PRs (t)">
                <Button variant="secondary" size="sm" onClick={() => handleDryRun()} disabled={dryRunning} loading={dryRunning}>
                  <Play className="h-3.5 w-3.5" />
                  Simulate
                  <kbd className="ml-1.5 text-2xs text-content-tertiary bg-surface-secondary rounded px-1 py-0.5 font-mono">T</kbd>
                </Button>
              </Tooltip>
              <button
                onClick={handleToggle}
                className={cn(
                  'rounded-full px-3 py-1 text-xs font-medium transition-colors',
                  policy.isActive
                    ? 'bg-success/10 text-success hover:bg-success/20'
                    : 'bg-surface-tertiary text-content-tertiary hover:bg-surface-secondary',
                )}
              >
                {policy.isActive ? 'Active' : 'Paused'}
              </button>
            </div>
          </div>
        </div>

        {/* Always-Visible Stats */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
          <StatCard
            label="Compliance"
            value={complianceRate !== null ? `${complianceRate}%` : '—'}
            suffix="pass rate"
          />
          <StatCard
            label="Checks"
            value={String(policy.evaluationCount)}
            suffix="last 7d"
          />
          <StatCard
            label="Repos"
            value={repos.length > 0 ? String(repos.length) : 'All'}
            suffix="covered"
          />
          {(policy.errorCount ?? 0) > 0 ? (
            <button
              onClick={() => setActiveTab('evaluations')}
              className="rounded-xl border border-warning/20 bg-warning/[0.03] p-4 text-left group cursor-pointer hover:bg-warning/[0.06] transition-colors"
            >
              <div className="flex items-center justify-between">
                <p className="text-2xs text-warning uppercase tracking-wide font-medium">Error rate</p>
                <ArrowUpRight className="h-3 w-3 text-warning/50 group-hover:text-warning transition-colors" />
              </div>
              <div className="flex items-center gap-1.5 mt-1">
                <p className="text-xl font-semibold text-warning">{errorRate}%</p>
                {errorTrending === 'up' && <TrendingUp className="h-3.5 w-3.5 text-danger" aria-label="Error rate rising" />}
                {errorTrending === 'down' && <TrendingDown className="h-3.5 w-3.5 text-success" aria-label="Error rate falling" />}
              </div>
            </button>
          ) : (
            <StatCard label="Error rate" value="0%" suffix="errors" />
          )}
        </div>

        {/* Advisory/Warn Progress Indicator */}
        {policy.enforcementLevel !== 'block' && policy.isActive && !policy.readyToPromote && policy.promotionProgress && (
          <PromotionProgress
            daysSinceAdvisory={policy.promotionProgress.daysSinceAdvisory}
            daysRequired={policy.promotionProgress.daysRequired}
            evaluationCount={policy.promotionProgress.evaluationCount}
            evaluationsRequired={policy.promotionProgress.evaluationsRequired}
            onSimulate={() => handleDryRun()}
          />
        )}

        {/* Health Banners */}
        {health && (() => {
          if (health.level === 'healthy' || health.level === 'paused') return null;

          if (health.level === 'auto-paused' && policy.circuitBreakerTrippedAt) {
            const elapsed = Date.now() - new Date(policy.circuitBreakerTrippedAt).getTime();
            const cooldownMs = 30 * 60 * 1000;
            const remainingMin = Math.ceil(Math.max(0, cooldownMs - elapsed) / 60_000);
            const tripCount = policy.circuitBreakerTripCount ?? 0;

            return (
              <motion.div
                role="status"
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                className="rounded-xl border border-warning/20 bg-warning/[0.03] px-4 py-3 mb-6"
              >
                <div className="flex items-start gap-3">
                  <div className="relative mt-0.5 shrink-0">
                    <div className="h-2.5 w-2.5 rounded-full bg-warning" />
                    <motion.div
                      className="absolute inset-0 h-2.5 w-2.5 rounded-full bg-warning"
                      animate={{ opacity: [0.2, 0.5, 0.2] }}
                      transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut' }}
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-medium text-content-primary">Checks temporarily paused</p>
                      <Badge variant="warning">auto-paused</Badge>
                    </div>
                    <p className="text-xs text-content-tertiary mt-1">
                      Automatically paused after {policy.errorCount ?? 0} errors to protect your PRs. This usually means your GitHub connection needs attention.
                      {tripCount > 1 && (
                        <span className="text-warning">
                          {' '}Paused {tripCount} times.{' '}
                          <Link href="/integrations" className="underline hover:text-warning/80">Check integration settings</Link>
                        </span>
                      )}
                    </p>
                    <p className="text-2xs text-content-tertiary mt-2">
                      Will auto-retry in {remainingMin} minutes, or resume manually.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Link href="/integrations?highlight=github" className="text-xs text-accent hover:text-accent-muted transition-colors">
                      Check connection
                    </Link>
                    <button onClick={handleResetCircuitBreaker} className="text-xs text-warning hover:text-warning/80 transition-colors">
                      Resume checks
                    </button>
                    <button
                      onClick={() => setActiveTab('gaps')}
                      className="text-xs text-content-secondary hover:text-content-primary transition-colors"
                    >
                      View gap history
                    </button>
                  </div>
                </div>
              </motion.div>
            );
          }

          const errorCount = policy.errorCount ?? 0;
          const isErrorRateIssue = errorCount > 0;
          type BannerConfig = { border: string; bg: string; title: string; description: string; action: { label: string; tab: string } | null; secondaryAction: { label: string; href: string } | null; guidance?: string };
          const bannerConfig: Record<string, BannerConfig> = {
            'awaiting': {
              border: 'border-content-tertiary/30', bg: 'bg-surface-secondary/50',
              title: 'Awaiting first check',
              description: 'This policy will run the next time a PR is pushed to a connected repo.',
              action: null, secondaryAction: null,
            },
            'erroring': isErrorRateIssue
              ? {
                  border: 'border-warning/30', bg: 'bg-warning/5',
                  title: 'Check errors detected',
                  description: `${errorCount} check errors. Checks were skipped to avoid blocking PRs.`,
                  action: { label: 'View check history', tab: 'evaluations' },
                  secondaryAction: { label: 'Check integrations', href: '/integrations' },
                  guidance: 'Common causes: GitHub token expired, repository permissions changed, or API rate limits.',
                }
              : {
                  border: 'border-warning/30', bg: 'bg-warning/5',
                  title: 'High failure rate',
                  description: `${policy.failCount} of ${policy.evaluationCount} checks failed.`,
                  action: { label: 'View check history', tab: 'evaluations' },
                  secondaryAction: null,
                  guidance: 'Review the failing checks below to understand why PRs aren\'t passing.',
                },
          };

          const config = bannerConfig[health.level];
          if (!config) return null;

          return (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              className={cn('rounded-xl border px-4 py-3 mb-6', config.border, config.bg)}
            >
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-content-primary">{config.title}</p>
                  <p className="text-xs text-content-tertiary mt-0.5">{config.description}</p>
                  {config.guidance && (
                    <p className="text-2xs text-content-tertiary mt-1">{config.guidance}</p>
                  )}
                </div>
                <div className="flex items-center gap-3 shrink-0 ml-4">
                  {config.secondaryAction && (
                    <Link href={config.secondaryAction.href} className="text-xs text-content-tertiary hover:text-content-secondary transition-colors whitespace-nowrap">
                      {config.secondaryAction.label}
                    </Link>
                  )}
                  {config.action && (
                    <button onClick={() => setActiveTab(config.action!.tab)} className="text-xs text-accent hover:text-accent-muted transition-colors whitespace-nowrap">
                      {config.action.label}
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          );
        })()}

        {/* Promotion Banner */}
        {policy.readyToPromote && health && !needsAttention(health) && !promotionDismissed && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-xl border border-accent/30 bg-accent/5 px-4 py-3 mb-6 flex items-center justify-between"
          >
            <div>
              <p className="text-sm font-medium text-content-primary">Ready to promote</p>
              <p className="text-xs text-content-tertiary mt-0.5">
                This policy has been observing for 7+ days with {policy.evaluationCount} checks.
                {complianceRate !== null && ` ${complianceRate}% pass rate.`}
              </p>
            </div>
            <PermissionGate permission="canPromotePolicy">
              <Button size="sm" onClick={handlePromoteClick} disabled={!canPromotePolicy}>
                Promote to {policy.enforcementLevel === 'advisory' ? 'Warn' : 'Require'}
              </Button>
            </PermissionGate>
          </motion.div>
        )}

        {/* Promotion Impact Preview Dialog */}
        {showPromotionPreview && policy && (() => {
          const nextLevel = policy.enforcementLevel === 'advisory' ? 'warn' : 'block';
          const hasSimulated = dryRunResults !== null;
          return (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              className="rounded-xl border border-accent/30 bg-surface-secondary/50 px-4 py-4 mb-6"
            >
              <div className="flex items-center gap-2 mb-3">
                <Badge variant="default">{ENFORCEMENT_LABELS[policy.enforcementLevel] ?? policy.enforcementLevel}</Badge>
                <span className="text-content-tertiary">→</span>
                <Badge variant="default">
                  {policy.enforcementLevel === 'advisory' ? 'Warn' : 'Require'}
                </Badge>
              </div>
              <p className="text-xs text-content-secondary mb-1">
                In the last {Math.floor(policy.promotionProgress?.daysSinceAdvisory ?? 0)} days, this policy evaluated{' '}
                {policy.evaluationCount ?? 0} PRs.
              </p>
              {recentFailures.length > 0 && (
                <>
                  <p className="text-xs text-content-secondary mb-2">
                    Of those, {summary.failed} failed. At the new level, these PRs would have been{' '}
                    {policy.enforcementLevel === 'advisory' ? 'warned about' : 'blocked'}.
                  </p>
                  <div className="space-y-1 mb-3">
                    {recentFailures.map((e) => (
                      <div key={e.id} className="flex items-center gap-2 text-2xs text-content-tertiary">
                        <X className="h-3 w-3 text-danger shrink-0" />
                        <span>{e.repo}</span>
                        <span>#{e.prNumber}</span>
                        <span className="text-content-tertiary">{formatRelative(e.evaluatedAt)}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
              {!hasSimulated && (
                <div className="flex items-center gap-2 text-2xs text-content-tertiary mb-2">
                  <AlertCircle className="h-3 w-3 shrink-0" />
                  <span>
                    {nextLevel === 'block'
                      ? 'We recommend running a simulation before promoting to Require.'
                      : 'You haven\'t run a simulation recently.'}
                  </span>
                  <button onClick={() => handleDryRun()} className="text-accent hover:text-accent-muted transition-colors">
                    Simulate first
                  </button>
                </div>
              )}
              {nextLevel === 'block' && (
                <p id="promote-block-warning" className="text-xs text-content-tertiary mb-2">
                  PRs that fail this policy will be blocked from merging.
                </p>
              )}
              {nextLevel === 'warn' && (
                <p id="promote-warn-info" className="text-xs text-content-tertiary mb-2">
                  Failing PRs will receive a warning comment.
                </p>
              )}
              <div className="flex items-center gap-2">
                <PermissionGate permission="canPromotePolicy">
                  <Button
                    size="sm"
                    variant={nextLevel === 'block' ? 'danger' : 'primary'}
                    onClick={handlePromote}
                    disabled={promoting || !canPromotePolicy}
                    loading={promoting}
                    aria-describedby={nextLevel === 'block' ? 'promote-block-warning' : 'promote-warn-info'}
                  >
                    {promoting ? 'Promoting...' : `Promote to ${nextLevel === 'block' ? 'Require' : 'Warn'}`}
                  </Button>
                </PermissionGate>
                <Button size="sm" variant="secondary" onClick={() => { setShowPromotionPreview(false); setPromotionDismissed(true); }}>
                  Remind me later
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setShowPromotionPreview(false)}>
                  Cancel
                </Button>
              </div>
            </motion.div>
          );
        })()}

        {/* Tabs */}
        <Tabs
          tabs={[
            { id: 'overview', label: 'Rules' },
            { id: 'evaluations', label: 'Check history' },
            { id: 'gaps', label: 'Coverage gaps' },
            { id: 'overrides', label: 'Overrides' },
            { id: 'settings', label: 'Settings' },
          ]}
          activeTab={activeTab}
          onTabChange={setActiveTab}
        >
          {/* Rules Tab (was Overview) */}
          {activeTab === 'overview' && (
            <div className="space-y-6">
              {!editing ? (
                <>
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-medium text-content-secondary">Conditions</p>
                    <Button variant="ghost" size="xs" onClick={startEditing}>
                      Edit
                    </Button>
                  </div>
                  <ConditionSyntax
                    conditions={conditions}
                    enforcementLevel={policy.enforcementLevel}
                    repos={repos}
                    mode="expanded"
                  />
                  <div>
                    <p className="text-xs font-medium text-content-secondary mb-2">Enforcement</p>
                    <EnforcementBadge level={policy.enforcementLevel} />
                  </div>
                  {policy.message && (
                    <div>
                      <p className="text-xs font-medium text-content-secondary mb-2">Violation message</p>
                      <div className="rounded-lg bg-surface-secondary/50 border border-edge px-4 py-3 text-sm text-content-secondary">
                        {policy.message}
                      </div>
                    </div>
                  )}
                  <div>
                    <p className="text-xs font-medium text-content-secondary mb-2">Scope</p>
                    <div className="flex flex-wrap gap-1.5">
                      {repos.length > 0
                        ? repos.map((r) => {
                            const inaccessible = knownRepos.length > 0 && !knownRepos.includes(r);
                            return (
                              <Badge key={r} variant={inaccessible ? 'warning' : 'default'}>
                                {r}{inaccessible && ' (not accessible)'}
                              </Badge>
                            );
                          })
                        : <span className="text-xs text-content-tertiary">All repositories</span>
                      }
                    </div>
                    {repos.length > 0 && knownRepos.length > 0 && repos.some((r) => !knownRepos.includes(r)) && (
                      <p className="text-2xs text-warning mt-2 flex items-center gap-1">
                        <AlertTriangle className="h-3 w-3 shrink-0" />
                        {repos.filter((r) => !knownRepos.includes(r)).length} repo{repos.filter((r) => !knownRepos.includes(r)).length === 1 ? '' : 's'} no longer accessible.
                      </p>
                    )}
                    {reposFetchFailed && repos.length > 0 && (
                      <p className="text-2xs text-content-tertiary mt-2">
                        Could not verify repo access. Accessibility warnings may be missing.
                      </p>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-xs font-medium text-accent">Editing policy</p>
                    <div className="flex gap-2">
                      <Button variant="ghost" size="xs" onClick={() => setShowDiff(!showDiff)}>
                        {showDiff ? 'Hide diff' : 'Show diff'}
                      </Button>
                      <Button variant="ghost" size="xs" onClick={cancelEditing}>Cancel</Button>
                      <Button size="xs" onClick={handleSaveEdit} disabled={saving} loading={saving}>
                        {saving ? 'Saving...' : 'Save changes'}
                      </Button>
                    </div>
                  </div>

                  {showDiff && (
                    <div className="mb-4">
                      <p className="text-2xs font-medium text-content-tertiary mb-2">Changes preview</p>
                      <PolicyDiff
                        before={{
                          conditions: conditions,
                          enforcementLevel: policy.enforcementLevel,
                          repos,
                          message: policy.message,
                        }}
                        after={{
                          conditions: {
                            logic: editLogic,
                            conditions: editConditions.filter((c) => c.provider && c.check && c.operator).map((c) => ({
                              provider: c.provider, check: c.check, operator: c.operator as import('@tinyops/shared').Operator,
                              value: c.value || undefined,
                            })),
                          },
                          enforcementLevel: editEnforcement,
                          repos: editRepos,
                          message: editMessage,
                        }}
                      />
                    </div>
                  )}

                  <ClauseBuilder
                    logic={editLogic}
                    conditions={editConditions}
                    onLogicChange={setEditLogic}
                    onConditionsChange={setEditConditions}
                    dataUnavailableBehavior={editDataUnavailableBehavior}
                    onDataUnavailableBehaviorChange={setEditDataUnavailableBehavior}
                    enforcementLevel={editEnforcement as 'advisory' | 'warn' | 'block'}
                    isEditMode
                  />
                  <div className="mt-4">
                    <EnforcementPicker value={editEnforcement} onChange={setEditEnforcement} />
                  </div>
                  <div className="mt-4">
                    <label className="text-xs font-medium text-content-secondary">Violation Message</label>
                    <textarea
                      value={editMessage}
                      onChange={(e) => setEditMessage(e.target.value)}
                      maxLength={500}
                      rows={2}
                      className="mt-1 w-full px-3 py-2 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all resize-none"
                    />
                  </div>
                  <div className="mt-4">
                    <ScopePicker repos={editRepos} onChange={setEditRepos} />
                  </div>
                </>
              )}
            </div>
          )}

          {/* Check History Tab */}
          {activeTab === 'evaluations' && (
            <div className="space-y-2">
              {/* Observe mode summary */}
              {isSubBlockLevel && wouldHaveBlockedCount > 0 && evaluations.length > 0 && (
                <div className="rounded-lg bg-warning/5 border border-warning/20 px-3 py-2 mb-2">
                  <p className="text-xs text-content-secondary">
                    {policy?.enforcementLevel === 'advisory'
                      ? <>In observe mode, <span className="font-medium text-warning">{wouldHaveBlockedCount}</span> of {summary.failed} failed checks would have blocked PRs at the Require level.</>
                      : <>At warn level, <span className="font-medium text-warning">{wouldHaveBlockedCount}</span> of {summary.failed} failed checks would block PRs if promoted to Require.</>
                    }
                  </p>
                </div>
              )}

              {evaluations.length >= 5 && (
                <div className="mb-3">
                  <EvaluationTimeline
                    evaluations={evaluations}
                    onTickClick={(id) => {
                      const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                      document.getElementById(`eval-${id}`)?.scrollIntoView({
                        behavior: prefersReduced ? 'instant' : 'smooth',
                      });
                    }}
                  />
                </div>
              )}

              {evaluations.length > 0 && (
                <div className="flex items-center gap-4 rounded-lg bg-surface-secondary/30 px-3 py-2 mb-1">
                  <span className="text-2xs text-content-tertiary">
                    <span className="text-content-secondary font-medium">{summary.passed}</span> passed
                  </span>
                  <span className="text-2xs text-content-tertiary">
                    <span className="text-content-secondary font-medium">{summary.failed}</span> failed
                  </span>
                  {summary.errors > 0 && (
                    <span className="text-2xs text-content-tertiary">
                      <span className="text-warning font-medium">{summary.errors}</span> errors
                    </span>
                  )}
                  {summary.skipped > 0 && (
                    <span className="text-2xs text-content-tertiary">
                      <span className="text-content-tertiary font-medium">{summary.skipped}</span> skipped
                    </span>
                  )}
                  <div className="ml-auto">
                    <PermissionGate permission="canRetryEvaluation">
                      <Button
                        size="xs"
                        variant="secondary"
                        disabled={!canRetryEvaluation}
                        onClick={async () => {
                          try {
                            await apiClient.retryEvaluation(id);
                            toast.success('Evaluation queued for retry');
                          } catch (err) {
                            showErrorToast(err);
                          }
                        }}
                      >
                        <RefreshCw className="h-3.5 w-3.5" /> Retry
                      </Button>
                    </PermissionGate>
                  </div>
                </div>
              )}

              {evaluations.length === 0 ? (
                <div className="text-center py-12">
                  <Clock className="h-8 w-8 text-content-tertiary mx-auto mb-3" />
                  <p className="text-sm text-content-secondary">No checks yet</p>
                  <p className="text-xs text-content-tertiary mt-1 mb-4">
                    This policy will evaluate the next time a PR is pushed to {repoSummary}.
                  </p>
                  <Button variant="secondary" size="sm" onClick={() => handleDryRun()} disabled={dryRunning} loading={dryRunning}>
                    <Play className="h-3.5 w-3.5" />
                    Simulate against recent PRs
                  </Button>
                </div>
              ) : (
                evaluations.map((e) => (
                  <EvaluationRow key={e.id} evaluation={e} isSubBlockLevel={isSubBlockLevel} />
                ))
              )}
            </div>
          )}

          {/* Coverage Gaps Tab */}
          {activeTab === 'gaps' && (
            <CoverageGapsTab policyId={id} policyName={policy.name} />
          )}

          {/* Overrides Tab */}
          {activeTab === 'overrides' && (
            evaluations.some((e) => e.overrideBy) || evaluations.length > 0 ? (
              <OverrideList policyId={id} canApprove={canApprove} currentUserId={currentUserId} />
            ) : (
              <div className="text-center py-12">
                <ShieldOff className="h-8 w-8 text-content-tertiary mx-auto mb-3" />
                <p className="text-sm text-content-secondary">No overrides requested</p>
                <p className="text-xs text-content-tertiary mt-1">
                  When a team member needs to bypass this policy for a specific PR, their override request will appear here.
                </p>
              </div>
            )
          )}

          {/* Settings Tab */}
          {activeTab === 'settings' && (
            <div className="space-y-6">
              <div className="rounded-xl border border-edge bg-surface-secondary/30 p-4">
                <p className="text-sm font-medium text-content-primary mb-1">Notification preferences</p>
                <p className="text-xs text-content-tertiary mb-3">
                  Get notified when this policy catches a violation or encounters errors.
                </p>
                <Link href="/settings?tab=notifications">
                  <Button variant="secondary" size="sm">Manage notifications</Button>
                </Link>
              </div>

              <div className="rounded-xl border border-danger/20 p-4">
                <p className="text-sm font-medium text-danger mb-1">Delete Policy</p>
                <p className="text-xs text-content-tertiary mb-3">
                  This will permanently remove this policy and all its check history.
                </p>
                <Button variant="danger" size="sm" onClick={handleDelete} disabled={deleting}>
                  <Trash2 className="h-3.5 w-3.5" />
                  {deleting ? 'Deleting...' : 'Delete Policy'}
                </Button>
              </div>
            </div>
          )}
        </Tabs>

        {showSimulation && dryRunResults && dryRunStale && (
          <div
            className="flex items-center gap-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-sm mb-3"
            role="status"
            aria-live="polite"
          >
            <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" aria-hidden="true" />
            <span className="text-amber-200/80">
              Policy was updated since this simulation ran. Results may not reflect current conditions.
            </span>
            <button
              onClick={() => handleDryRun()}
              className="ml-auto text-xs font-medium text-primary hover:underline shrink-0"
              aria-label="Re-run simulation with updated policy"
            >
              Re-simulate
            </button>
          </div>
        )}

        <SimulationPanel
          open={showSimulation}
          onClose={() => setShowSimulation(false)}
          policyName={policy.name}
          enforcementLevel={policy.enforcementLevel}
          repos={repos}
          results={dryRunResults}
          isRunning={dryRunning}
          onRerun={() => handleDryRun()}
          onEditConditions={() => {
            setShowSimulation(false);
            startEditing();
            setActiveTab('overview');
          }}
          prState={prState}
          onPrStateChange={handlePrStateChange}
        />

        {/* Screen reader announcements */}
        <div className="sr-only" aria-live="polite">
          {showSimulation && dryRunResults && `Simulation complete: ${dryRunResults.summary.passed} of ${dryRunResults.summary.total} passed`}
        </div>

        <ConfirmationModal
          open={showStaleConfirm}
          onConfirm={() => {
            setShowStaleConfirm(false);
            pendingStaleSaveRef.current?.();
            pendingStaleSaveRef.current = null;
          }}
          onCancel={() => {
            setShowStaleConfirm(false);
            pendingStaleSaveRef.current = null;
          }}
          title="Overwrite newer changes?"
          description="This policy was modified by another user since you opened it. Saving will overwrite their changes."
          confirmLabel="Overwrite"
          confirmingLabel="Overwriting..."
        />
      </div>
    </PageTransition>
  );
}
