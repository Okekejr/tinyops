'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Plus, AlertTriangle, RefreshCw, Search, X, CheckSquare, Shield, Loader2, ChevronLeft, ChevronRight } from 'lucide-react';
import { useRepoContext } from '@/contexts/repo-context';
import { ScopeBadge } from '@/components/dashboard/scope-badge';
import { Button } from '@/components/ui/button';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { PageTransition } from '@/components/ui/motion';
import { Skeleton } from '@/components/ui/skeleton';
import { MiniSparkline } from '@/components/ui/mini-sparkline';
import { StatusPulse } from '@/components/ui/status-pulse';
import { Tooltip } from '@/components/ui/tooltip';
import { PolicyCard } from '@/components/policies/policy-card';
import { CoverageBar } from '@/components/policies/coverage-bar';
import { ConnectionBanner } from '@/components/policies/connection-banner';
import { WebhookSecurityBanner } from '@/components/policies/webhook-security-banner';
import { GSAPReveal, GSAPStagger } from '@/components/motion/gsap-animations';
import { KeyboardHelp } from '@/components/policies/keyboard-help';
import { PolicyConstellation } from '@/components/policies/policy-constellation';
import { usePermissions } from '@/hooks/use-permissions';
import { apiClient, ApiError } from '@/lib/api-client';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import { formatError } from '@/lib/format-error';
import { InlineError } from '@/components/ui/inline-error';
import { cn } from '@/lib/utils';
import { formatRelative } from '@/lib/format-time';
import { computeHealth } from '@/lib/policy-health';
import { usePoll } from '@/hooks/use-poll';
import { DataFreshness } from '@/components/ui/data-freshness';
import type { Policy, PolicySummary, EnforcementHealthResponse, ValidationWarning } from '@tinyops/shared';
import { ValidationWarningsProvider } from '@/components/providers/validation-warnings-provider';
import { ConfigDegradationBanner } from '@/components/rules/config-degradation-banner';
import { RuleConfigStatus } from '@/components/rules/rule-config-status';

type FilterType = 'all' | 'attention' | 'active';

const PAGE_SIZE = 20;

export default function PoliciesPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const reducedMotion = useReducedMotion();
  const { canDeleteRule } = usePermissions();
  const canDeleteRuleRef = useRef(canDeleteRule);
  canDeleteRuleRef.current = canDeleteRule;

  const [policies, setPolicies] = useState<Policy[]>([]);
  const [policyWarnings, setPolicyWarnings] = useState<ValidationWarning[]>([]);
  const [summary, setSummary] = useState<PolicySummary | null>(null);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [transitioning, setTransitioning] = useState(false);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [githubConnected, setGithubConnected] = useState<boolean | null>(null);
  const [totalRepoCount, setTotalRepoCount] = useState<number | null>(null);

  const [filter, setFilter] = useState<FilterType>(
    (searchParams.get('filter') as FilterType) ?? 'all',
  );
  const [query, setQuery] = useState(searchParams.get('q') ?? '');
  const [debouncedQuery, setDebouncedQuery] = useState(query);
  const [page, setPage] = useState(() => {
    const p = parseInt(searchParams.get('page') ?? '1', 10);
    return p > 0 ? p : 1;
  });

  const [deleteTarget, setDeleteTarget] = useState<Policy | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState(false);
  const [deletingIds, setDeletingIds] = useState<Set<string>>(new Set());
  const [bulkActionInFlight, setBulkActionInFlight] = useState(false);
  const [failedPolicyIds, setFailedPolicyIds] = useState<Set<string>>(new Set());
  const [toggleError, setToggleError] = useState<{ id: string; message: string } | null>(null);
  const [shakingId, setShakingId] = useState<string | null>(null);
  const shakeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [showKeyboardHelp, setShowKeyboardHelp] = useState(false);
  const [unhardenedCount, setUnhardenedCount] = useState<number | null>(null);
  const [recentOutageCount, setRecentOutageCount] = useState(0);
  const [hardening, setHardening] = useState(false);
  const [showHardenConfirm, setShowHardenConfirm] = useState(false);
  const bulkActionInFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const deletedPolicyCacheRef = useRef<Policy | null>(null);
  const fetchIdRef = useRef(0);
  const hasNavigated = useRef(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [visibleTransition, setVisibleTransition] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    if (!transitioning) { setVisibleTransition(false); return; }
    const timer = setTimeout(() => setVisibleTransition(true), 150);
    return () => { clearTimeout(timer); setVisibleTransition(false); };
  }, [transitioning]);

  useEffect(() => {
    return () => {
      if (shakeTimerRef.current) clearTimeout(shakeTimerRef.current);
      if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
    };
  }, []);

  useEffect(() => {
    apiClient.getUnhardenedPolicyCount()
      .then((r) => { setUnhardenedCount(r.count); setRecentOutageCount(r.recentOutageCount ?? 0); })
      .catch(() => setUnhardenedCount(0));
  }, []);

  const handleHardenAll = async () => {
    setHardening(true);
    try {
      const result = await apiClient.hardenAllPolicies();
      toast.success(`${result.updated} policies updated to "Block deploy" behavior`);
      setUnhardenedCount(0);
      setShowHardenConfirm(false);
    } catch {
      toast.error('Failed to update policies');
    } finally {
      setHardening(false);
    }
  };

  // Keyboard shortcuts
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable) return;

      if (e.key === 'n' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        router.push('/policies/new');
      }
      if (e.key === '/' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
      if (e.key === 'Escape') {
        if (selectedIds.size > 0) { setSelectedIds(new Set()); return; }
        if (query) { setQuery(''); return; }
      }
      if (e.key === '?' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setShowKeyboardHelp((v) => !v);
      }
      if (e.key === '[' && !e.metaKey && !e.ctrlKey && totalPages > 1) {
        if (page > 1) { e.preventDefault(); setPage((p) => p - 1); }
      }
      if (e.key === ']' && !e.metaKey && !e.ctrlKey && totalPages > 1) {
        if (page < totalPages) { e.preventDefault(); setPage((p) => p + 1); }
      }
      if (e.shiftKey && e.key === 'A' && policies.length > 0) {
        e.preventDefault();
        setSelectedIds(new Set(policies.map((p) => p.id)));
        return;
      }
      if (e.key === 'Delete' && selectedIds.size > 0) {
        e.preventDefault();
        if (canDeleteRuleRef.current()) {
          setBulkDeleteConfirm(true);
        } else {
          toast('Delete requires admin or owner role', { duration: 3000 });
        }
        return;
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [router, selectedIds, query, page, totalPages, policies]);

  // URL state sync
  useEffect(() => {
    const params = new URLSearchParams();
    if (filter !== 'all') params.set('filter', filter);
    if (debouncedQuery) params.set('q', debouncedQuery);
    if (page > 1) params.set('page', String(page));
    const qs = params.toString();
    const newUrl = qs ? `/policies?${qs}` : '/policies';
    window.history.replaceState(null, '', newUrl);
  }, [filter, debouncedQuery, page]);

  const { activeRepo } = useRepoContext();

  // Debounce search
  useEffect(() => {
    const isMobile = window.matchMedia('(pointer: coarse)').matches;
    const delay = isMobile ? 300 : 200;
    const timer = setTimeout(() => {
      setDebouncedQuery(query);
      setPage(1);
    }, delay);
    return () => clearTimeout(timer);
  }, [query]);

  // Fetch policies (server-side pagination)
  useEffect(() => {
    const id = ++fetchIdRef.current;
    const isInitial = policies.length === 0 && loading;
    if (!isInitial) setTransitioning(true);

    apiClient.getPolicies({
      page,
      pageSize: PAGE_SIZE,
      filter: filter !== 'all' ? filter : undefined,
      search: debouncedQuery || undefined,
      repo: activeRepo || undefined,
    }).then((res) => {
      if (id !== fetchIdRef.current) return;
      if (res.data.length === 0 && page > 1 && res.total > 0) {
        setPage(res.totalPages);
        return;
      }
      setPolicies(res.data);
      setPolicyWarnings(res.warnings ?? []);
      setTotal(res.total);
      setTotalPages(res.totalPages);
      setLoading(false);
      setTransitioning(false);
    }).catch((e) => {
      if (id !== fetchIdRef.current) return;
      setPolicyWarnings([]);
      setError(e instanceof Error ? e.message : String(e));
      setLoading(false);
      setTransitioning(false);
    });
  }, [page, debouncedQuery, filter, activeRepo]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fetch summary (parallel, with retry)
  const fetchSummary = useCallback((retryCount = 0) => {
    setSummaryLoading(true);
    setSummaryError(false);
    apiClient.getPolicySummary()
      .then((s) => { setSummary(s); setSummaryLoading(false); })
      .catch(() => {
        if (retryCount < 1) {
          setTimeout(() => fetchSummary(retryCount + 1), 3000);
        } else {
          setSummaryLoading(false);
          setSummaryError(true);
        }
      });
  }, []);

  useEffect(() => { fetchSummary(); }, [fetchSummary]);

  useEffect(() => {
    const totalErrors = summary?.totalErrors ?? 0;
    const rate = summary?.evaluationReliabilityRate ?? null;
    if (totalErrors > 0 && rate !== null && rate < 90) {
      const dismissedRate = sessionStorage.getItem('eval-reliability-dismissed');
      if (dismissedRate === String(rate)) return;
      toast.warning(
        `Policy checks are partially failing. ${totalErrors} evaluation errors detected.`,
        {
          id: 'eval-reliability-warning',
          duration: Infinity,
          dismissible: true,
          action: {
            label: 'View affected',
            onClick: () => {
              setFilter('attention');
              sessionStorage.setItem('eval-reliability-dismissed', String(rate));
            },
          },
          onDismiss: () => {
            sessionStorage.setItem('eval-reliability-dismissed', String(rate));
          },
        },
      );
    }
  }, [summary]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshList = useCallback(() => {
    setTransitioning(true);
    Promise.all([
      apiClient.getPolicies({
        page,
        pageSize: PAGE_SIZE,
        filter: filter !== 'all' ? filter : undefined,
        search: debouncedQuery || undefined,
        repo: activeRepo || undefined,
      }),
      apiClient.getPolicySummary(),
    ]).then(([res, sum]) => {
      setPolicies(res.data);
      setPolicyWarnings(res.warnings ?? []);
      setTotal(res.total);
      setTotalPages(res.totalPages);
      setSummary(sum);
      setTransitioning(false);
    }).catch(() => setTransitioning(false));
  }, [page, debouncedQuery, filter, activeRepo]);

  const refreshListRef = useRef(refreshList);
  useEffect(() => { refreshListRef.current = refreshList; }, [refreshList]);

  // Clear selections on page change
  const prevPageRef = useRef(page);
  useEffect(() => {
    if (prevPageRef.current !== page) {
      if (selectedIds.size > 0) {
        setSelectedIds(new Set());
        toast('Selection cleared', {
          description: 'Bulk actions apply to the current page.',
          duration: 3000,
        });
      }
      prevPageRef.current = page;
    }
  }, [page, selectedIds.size]);

  useEffect(() => {
    if (!bulkDeleting) return;
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [bulkDeleting]);

  const checkGithubConnection = useCallback(() => {
    apiClient.getIntegrations().then((integrations) => {
      const github = (integrations as Array<Record<string, unknown>>).find(
        (i) => i.provider === 'github',
      );
      setGithubConnected(!!github && github.status === 'active');
    }).catch((e) => {
      setGithubConnected(false);
      showErrorToast(e);
    });

    apiClient.getGitHubRepos({ perPage: 100 })
      .then((res) => {
        setTotalRepoCount(res.repos?.length ?? 0);
      })
      .catch(() => setTotalRepoCount(null));
  }, []);

  useEffect(() => { checkGithubConnection(); }, [checkGithubConnection]);

  useEffect(() => {
    window.addEventListener('tinyops:integrations-changed', checkGithubConnection);
    return () => window.removeEventListener('tinyops:integrations-changed', checkGithubConnection);
  }, [checkGithubConnection]);

  const healthMap = useMemo(
    () => new Map(policies.map((p) => [p.id, computeHealth(p)])),
    [policies],
  );

  const { data: enforcementHealth, isStale: healthStale, isWarning: healthWarning, isFetching: healthFetching, lastSuccessAt: healthLastSuccess, refresh: refreshHealth } = usePoll<EnforcementHealthResponse>(
    () => apiClient.getEnforcementHealth(),
    60_000,
  );
  const confidenceMap = useMemo(
    () => new Map((enforcementHealth?.policies ?? []).map(p => [p.policyId, p.confidence])),
    [enforcementHealth],
  );

  const complianceRate = summary?.complianceRate ?? null;
  const attentionCount = summary?.attentionCount ?? 0;
  const activeCount = summary?.active ?? 0;

  const sparklineData = useMemo(() => {
    const rates = policies
      .filter((p) => p.evaluationCount > 0)
      .slice(0, 10)
      .map((p) => Math.round((p.passCount / p.evaluationCount) * 100));
    return rates.length >= 2 ? rates : [];
  }, [policies]);

  const coveredCount = summary?.coveredRepoCount ?? 0;
  const effectiveCovered = summary?.hasAllReposPolicy && totalRepoCount !== null
    ? totalRepoCount
    : coveredCount;

  const lastEvaluatedAt = summary?.lastEvaluatedAt ?? null;

  // Focus first card after page navigation (not on initial/bookmark load)
  useEffect(() => {
    if (!hasNavigated.current) { hasNavigated.current = true; return; }
    if (loading || transitioning) return;
    requestAnimationFrame(() => {
      const firstCard = document.querySelector('[role="list"] [role="listitem"]');
      if (firstCard instanceof HTMLElement) firstCard.focus({ preventScroll: true });
    });
  }, [policies]); // eslint-disable-line react-hooks/exhaustive-deps

  // Handlers
  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    deletedPolicyCacheRef.current = { ...deleteTarget };
    try {
      await apiClient.deletePolicy(deleteTarget.id);
      setDeleteTarget(null);
      refreshListRef.current();
      toast('Policy deleted', {
        description: 'Evaluation history has been removed.',
        action: {
          label: 'Recreate from config',
          onClick: () => handleRecreateFromConfig(),
        },
        duration: 10000,
      });
    } catch (e) {
      showErrorToast(e);
      deletedPolicyCacheRef.current = null;
    } finally {
      setDeleting(false);
    }
  };

  const handleRecreateFromConfig = async () => {
    const cached = deletedPolicyCacheRef.current;
    if (!cached) return;
    try {
      await apiClient.createPolicy({
        name: cached.name.slice(0, 64),
        type: cached.type,
        enforcementLevel: cached.enforcementLevel,
        conditions: cached.conditions,
        repos: cached.repos,
        message: cached.message,
      });
      refreshListRef.current();
      toast.success('Policy recreated in paused state', {
        description: 'This is a new policy. Evaluation history starts fresh.',
      });
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      toast.error(
        status === 409
          ? 'A policy with this name already exists.'
          : 'Could not recreate policy. Plan limit may have been reached.',
      );
    } finally {
      deletedPolicyCacheRef.current = null;
    }
  };

  const handleToggle = async (policy: Policy) => {
    setToggleError(null);
    if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
    setPolicies((prev) =>
      prev.map((p) => (p.id === policy.id ? { ...p, isActive: !p.isActive } : p)),
    );
    try {
      policy.isActive
        ? await apiClient.deactivatePolicy(policy.id)
        : await apiClient.activatePolicy(policy.id);
      toast.success(policy.isActive ? 'Policy paused' : 'Policy activated');
      refreshListRef.current();
    } catch (e) {
      setPolicies((prev) =>
        prev.map((p) => (p.id === policy.id ? { ...p, isActive: policy.isActive } : p)),
      );
      setShakingId(policy.id);
      if (shakeTimerRef.current) clearTimeout(shakeTimerRef.current);
      shakeTimerRef.current = setTimeout(() => setShakingId(null), 300);
      const formatted = formatError(e);
      setToggleError({
        id: policy.id,
        message: formatted.message || 'Failed to update policy. Try again.',
      });
      dismissTimerRef.current = setTimeout(() => setToggleError(null), 10_000);
    }
  };

  const handleDuplicate = async (policy: Policy) => {
    try {
      await apiClient.duplicatePolicy(policy.id);
      refreshListRef.current();
      toast.success('Policy duplicated. The copy starts inactive in observe mode. Activate it when ready.');
    } catch (e: unknown) {
      const err = e as { status?: number; details?: { resource?: string } };
      if (err.status === 403) {
        toast.error("You've reached your plan's policy limit. Upgrade or delete existing policies to make room.");
      } else {
        showErrorToast(e);
      }
    }
  };

  const handleBulkAction = useCallback(async (action: 'activate' | 'deactivate') => {
    if (bulkActionInFlightRef.current) return;
    bulkActionInFlightRef.current = true;
    setBulkActionInFlight(true);

    const ids = [...selectedIds];
    const newIsActive = action === 'activate';
    const previousStates = new Map(
      policies.filter((p) => ids.includes(p.id)).map((p) => [p.id, p.isActive]),
    );

    setPolicies((prev) =>
      prev.map((p) =>
        ids.includes(p.id) ? { ...p, isActive: newIsActive } : p,
      ),
    );

    try {
      const result = await apiClient.bulkPolicyAction(ids, action);
      if (!mountedRef.current) return;

      if (result.failed > 0 && result.errors) {
        const failedIds = new Set(result.errors.map(e => e.policyId));
        setPolicies((prev) =>
          prev.map((p) =>
            failedIds.has(p.id) ? { ...p, isActive: previousStates.get(p.id) ?? p.isActive } : p,
          ),
        );
        setSelectedIds(failedIds);
        setFailedPolicyIds(failedIds);
        toast.error(`${result.failed} policies could not be ${action}d`, {
          action: { label: 'Retry Failed', onClick: () => handleBulkAction(action) },
          duration: 8000,
        });
      } else {
        setSelectedIds(new Set());
        setFailedPolicyIds(new Set());
        toast.success(`${result.succeeded} policies ${action}d`, {
          action: {
            label: 'Undo',
            onClick: async () => {
              const inverseAction = action === 'activate' ? 'deactivate' : 'activate';
              try {
                await apiClient.bulkPolicyAction(ids, inverseAction);
                toast.success(`Undo complete. ${ids.length} policies ${inverseAction}d.`);
                if (mountedRef.current) refreshListRef.current();
              } catch {
                toast.error('Undo failed. Please refresh and check policy states.');
              }
            },
          },
          duration: 10000,
        });
      }

      refreshListRef.current();
    } catch {
      if (!mountedRef.current) return;
      setPolicies((prev) =>
        prev.map((p) => {
          const orig = previousStates.get(p.id);
          return orig !== undefined ? { ...p, isActive: orig } : p;
        }),
      );
      setSelectedIds(new Set(ids));
      toast.error(`Failed to ${action} policies`);
    } finally {
      bulkActionInFlightRef.current = false;
      setBulkActionInFlight(false);
    }
  }, [selectedIds, policies]);

  const handleBulkDelete = async () => {
    setBulkDeleting(true);
    setDeletingIds(new Set(selectedIds));
    setBulkDeleteConfirm(false);
    const deletingToast = toast.loading(`Deleting ${selectedIds.size} policies...`);

    try {
      const result = await apiClient.bulkPolicyAction([...selectedIds], 'delete');
      toast.dismiss(deletingToast);
      refreshListRef.current();

      if (result.failed > 0) {
        const failedIds = new Set(result.errors?.map((err) => err.policyId) ?? []);
        setSelectedIds(failedIds);

        const failedNames = result.errors
          ?.map((err) => {
            const policy = policies.find((p) => p.id === err.policyId);
            return policy?.name ?? err.policyId;
          })
          .slice(0, 5);
        const remaining = (result.errors?.length ?? 0) - (failedNames?.length ?? 0);

        toast.error(`${result.succeeded} deleted, ${result.failed} failed`, {
          description: failedNames
            ? `Failed: ${failedNames.join(', ')}${remaining > 0 ? ` +${remaining} more` : ''}`
            : 'Some policies could not be deleted.',
          duration: 8000,
        });
      } else {
        setSelectedIds(new Set());
        // TODO: remove after 2026-06-03
        if (typeof window !== 'undefined' && !localStorage.getItem('bulk-delete-fix-shown')) {
          localStorage.setItem('bulk-delete-fix-shown', '1');
          toast.success(`${result.succeeded} policies permanently deleted`, {
            description: 'Bulk actions have been improved. Previous permission issues have been resolved.',
            duration: 6000,
          });
        } else {
          toast.success(`${result.succeeded} policies permanently deleted`, {
            duration: 5000,
          });
        }
      }
    } catch (e) {
      toast.dismiss(deletingToast);
      showErrorToast(e);
    } finally {
      setBulkDeleting(false);
      setDeletingIds(new Set());
    }
  };

  const toggleSelect = (id: string) => {
    setFailedPolicyIds(new Set());
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setFailedPolicyIds(new Set());
    if (selectedIds.size === policies.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(policies.map((p) => p.id)));
    }
  };

  const hasSelection = selectedIds.size > 0;
  const deletingArray = useMemo(() => [...deletingIds], [deletingIds]);

  const handleFilterDegradedPolicies = () => {
    setFilter('attention');
    setPage(1);
  };

  return (
    <ValidationWarningsProvider warnings={policyWarnings} totalCount={total}>
    <PageTransition>
      <ScopeBadge />
      <div className="w-full">

        {/* Connection Banner */}
        <ConnectionBanner className="mb-4" />

        {/* Webhook Security Banner */}
        <WebhookSecurityBanner />

        {/* Config Degradation Banner */}
        <div className="mb-4">
          <ConfigDegradationBanner onFilter={handleFilterDegradedPolicies} />
        </div>

        {/* Data Unavailability Migration Banner */}
        {unhardenedCount !== null && unhardenedCount > 0 && (
          <div role="status" className="rounded-lg bg-warning/5 border border-warning/20 px-4 py-3 flex items-center gap-3 mb-6">
            <Shield className="h-5 w-5 text-warning shrink-0" />
            <div className="flex-1">
              <p className="text-sm font-medium text-content-primary">
                {unhardenedCount} {unhardenedCount === 1 ? 'policy allows' : 'policies allow'} deploys when provider data is unavailable
              </p>
              <p className="text-xs text-content-tertiary mt-0.5">
                When a provider like GitHub is unreachable, these policies let deploys through unchecked.
                {recentOutageCount > 0
                  ? ` Provider outages affected ${recentOutageCount} evaluation${recentOutageCount > 1 ? 's' : ''} in the last 30 days.`
                  : ' No outages recorded yet — we recommend hardening proactively.'}
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setShowHardenConfirm(true)}
            >
              Harden all
            </Button>
          </div>
        )}

        <ConfirmationModal
          open={showHardenConfirm}
          variant="warning"
          title="Harden all policies"
          description={`This will update ${unhardenedCount} ${unhardenedCount === 1 ? 'policy' : 'policies'} to block deploys when provider data is unavailable. This takes effect on the next evaluation — existing blocked PRs are not affected. You can revert individual policies from their edit page.`}
          confirmLabel="Harden all"
          confirmingLabel="Hardening..."
          onConfirm={handleHardenAll}
          onCancel={() => setShowHardenConfirm(false)}
          confirming={hardening}
        />

        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-lg font-semibold text-content-primary tracking-tight">Policies</h1>
            <p className="text-xs text-content-tertiary mt-0.5">Protect your repos with merge requirements</p>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/policies/templates">
              <Button variant="secondary" size="sm">Browse templates</Button>
            </Link>
            <Link href="/policies/new">
              <Button size="sm">
                <Plus className="h-3.5 w-3.5" />
                Create Policy
              </Button>
            </Link>
          </div>
        </div>

        {/* Loading Skeleton */}
        {loading && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-[72px] rounded-xl" />
              ))}
            </div>
            <Skeleton className="h-3 rounded-full w-full" />
            <div className="space-y-3">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-[120px] rounded-xl" />
              ))}
            </div>
          </div>
        )}

        {/* Error State */}
        {error && policies.length === 0 && (
          <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-danger/10">
              <AlertTriangle className="h-6 w-6 text-danger" />
            </div>
            <p className="text-sm text-content-secondary">{error}</p>
            <Button variant="secondary" size="sm" onClick={() => window.location.reload()}>
              <RefreshCw className="h-3.5 w-3.5" /> Retry
            </Button>
          </div>
        )}

        {/* Empty State */}
        {!loading && !error && (summary?.total ?? 0) === 0 && !debouncedQuery && filter === 'all' && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex flex-col items-center justify-center py-20 text-center"
          >
            {githubConnected === false ? (
              <>
                <ConnectionBanner className="mb-6 max-w-md" />
                <h2 className="text-base font-semibold text-content-primary mb-1">Connect GitHub to get started</h2>
                <p className="text-sm text-content-tertiary mb-6 max-w-md">
                  Policies check your pull requests against your team&apos;s rules. Connect your GitHub account to start creating policies.
                </p>
                <Link href="/integrations">
                  <Button size="md">Connect GitHub</Button>
                </Link>
              </>
            ) : (
              <>
                {/* Policy mockup card */}
                <motion.div
                  initial={reducedMotion ? undefined : { opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.4, delay: 0.1 }}
                  className="rounded-xl border border-edge bg-surface-secondary/30 p-4 mb-6 w-full max-w-md text-left pointer-events-none"
                >
                  <div className="flex items-center gap-2 mb-1">
                    <div className="h-2.5 w-2.5 rounded-full bg-success" />
                    <span className="text-sm font-medium text-content-primary flex-1">Require reviews for large PRs</span>
                    <span className="text-2xs font-medium uppercase tracking-wide bg-accent/10 text-accent rounded-full px-2 py-0.5">Require</span>
                  </div>
                  <p className="text-2xs text-content-tertiary mb-2">PR · 4 repos · 12d ago</p>
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 w-16 rounded-full bg-surface-secondary overflow-hidden">
                      <div className="h-full rounded-full bg-accent" style={{ width: '94%' }} />
                    </div>
                    <span className="text-2xs font-mono text-content-secondary">94%</span>
                    <span className="text-2xs text-content-tertiary ml-auto">142 checks</span>
                  </div>
                </motion.div>

                <h2 className="text-base font-semibold text-content-primary mb-1">Enforce standards across your repos</h2>
                <p className="text-sm text-content-tertiary mb-6 max-w-md">
                  Policies automatically check PRs against your team&apos;s rules. Block risky merges, require reviews, cap costs.
                </p>
                <div className="flex gap-3 mb-6">
                  <Link href="/policies/new">
                    <Button size="md">Create your first policy</Button>
                  </Link>
                </div>
                <p className="text-2xs text-content-tertiary mb-2">Or start from a template:</p>
                <div className="grid grid-cols-2 gap-2 max-w-md">
                  {['require-pr-reviews', 'cap-pr-size', 'enforce-labels', 'limit-spend'].map((tid) => (
                    <Link
                      key={tid}
                      href={`/policies/new?template=${tid}`}
                      className="rounded-lg border border-edge px-3 py-2 text-2xs text-content-secondary hover:bg-surface-secondary/50 hover:border-edge-secondary transition-colors text-left"
                    >
                      {tid.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                    </Link>
                  ))}
                </div>
              </>
            )}
          </motion.div>
        )}

        {/* Posture Header */}
        {!loading && (summary?.total ?? 0) > 0 && (
          <GSAPReveal from={{ opacity: 0, y: 24 }} to={{ opacity: 1, y: 0 }} delay={0}>
            <div className="mb-6 space-y-4">
              {/* Hero Metrics */}
              {summaryError && (
                <div className="rounded-xl border border-edge bg-surface-secondary/30 p-3 flex items-center justify-between">
                  <span className="text-xs text-content-tertiary">Unable to load metrics.</span>
                  <Button variant="ghost" size="xs" onClick={() => fetchSummary()}>Retry</Button>
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* Compliance Rate (Hero) */}
                <div className="rounded-xl border border-edge bg-surface-secondary/30 p-4">
                  {summaryLoading ? <Skeleton className="h-[52px] rounded-lg" /> : (
                  <Tooltip content="Compliance rate shows what percentage of checked PRs passed all conditions.">
                    <div>
                      <p className="text-2xs text-content-tertiary uppercase tracking-wide mb-1">Compliance</p>
                      <div className="flex items-center gap-3">
                        <span className="text-3xl font-bold text-content-primary">
                          {complianceRate !== null ? `${complianceRate}%` : '—'}
                        </span>
                        {sparklineData.length >= 2 && (
                          <MiniSparkline data={sparklineData} width={64} height={20} />
                        )}
                      </div>
                    </div>
                  </Tooltip>
                  )}
                </div>

                {/* Active Policies / Reliability */}
                {summaryLoading ? (
                  <div className="rounded-xl border border-edge bg-surface-secondary/30 p-4"><Skeleton className="h-[36px] rounded-lg" /></div>
                ) : (summary?.evaluationReliabilityRate ?? null) !== null && summary!.evaluationReliabilityRate! < 95 ? (
                  <button
                    onClick={() => setFilter('attention')}
                    className="rounded-xl border border-warning/20 bg-warning/5 p-4 text-left transition-colors hover:bg-warning/10"
                  >
                    <p className="text-2xs font-medium text-warning uppercase tracking-wide mb-1">
                      Eval Reliability
                    </p>
                    <p className="text-2xl font-semibold text-warning">
                      {summary!.evaluationReliabilityRate}%
                    </p>
                    <p className="text-2xs text-content-tertiary mt-0.5">
                      of checks completing ({activeCount} active)
                    </p>
                  </button>
                ) : (
                  <div className="rounded-xl border border-edge bg-surface-secondary/30 p-4">
                    <p className="text-2xs text-content-tertiary uppercase tracking-wide mb-1">Active</p>
                    <div className="flex items-center gap-2">
                      <span className="text-xl font-semibold text-content-primary">
                        {activeCount}
                      </span>
                      <StatusPulse status="active" size="sm" />
                    </div>
                  </div>
                )}

                {/* Need Action */}
                {summaryLoading ? (
                  <div className="rounded-xl border border-edge bg-surface-secondary/30 p-4"><Skeleton className="h-[36px] rounded-lg" /></div>
                ) : (
                <motion.button
                  onClick={() => setFilter('attention')}
                  className={cn(
                    'rounded-xl border border-edge bg-surface-secondary/30 p-4 text-left transition-colors hover:bg-interactive-hover',
                    attentionCount > 0 && 'border-warning/30',
                  )}
                  animate={
                    attentionCount > 0 && !reducedMotion
                      ? {
                          boxShadow: [
                            '0 0 0 0 rgba(16,185,129,0)',
                            '0 0 12px 4px rgba(16,185,129,0.15)',
                            '0 0 0 0 rgba(16,185,129,0)',
                          ],
                        }
                      : undefined
                  }
                  transition={
                    attentionCount > 0 ? { duration: 3, repeat: Infinity, ease: 'easeInOut' } : undefined
                  }
                  style={
                    attentionCount > 0 && reducedMotion
                      ? { boxShadow: '0 0 8px 2px rgba(16,185,129,0.1)' }
                      : undefined
                  }
                >
                  <p className="text-2xs text-content-tertiary uppercase tracking-wide mb-1">Need Action</p>
                  <span className={cn(
                    'text-xl font-semibold',
                    attentionCount > 0 ? 'text-warning' : 'text-content-primary',
                  )}>
                    {attentionCount}
                  </span>
                </motion.button>
                )}
              </div>

              {/* Coverage Bar */}
              {totalRepoCount !== null && totalRepoCount > 0 && (
                <CoverageBar covered={effectiveCovered} total={totalRepoCount} />
              )}

              {/* Activity + Filter Tabs */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="flex items-center gap-3 text-2xs text-content-tertiary">
                  {lastEvaluatedAt && (
                    <span>Last check: {formatRelative(lastEvaluatedAt)}</span>
                  )}
                  <PolicyConstellation policies={policies} healthMap={healthMap} />
                </div>
                <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Filter policies">
                  {([
                    { key: 'all' as FilterType, label: 'All' },
                    { key: 'attention' as FilterType, label: `Needs attention${attentionCount > 0 ? ` (${attentionCount})` : ''}` },
                    { key: 'active' as FilterType, label: 'Active' },
                  ] as const).map((f) => (
                    <button
                      key={f.key}
                      role="radio"
                      aria-checked={filter === f.key}
                      onClick={() => { setFilter(f.key); setPage(1); }}
                      className={cn(
                        'rounded-lg px-3 py-1.5 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-surface-primary outline-none',
                        filter === f.key
                          ? 'bg-accent/10 text-accent font-medium'
                          : 'text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary',
                      )}
                    >
                      {f.label}
                    </button>
                  ))}
                  {/* Bulk select toggle */}
                  <button
                    onClick={() => { setSelectedIds(new Set()); }}
                    className={cn(
                      'rounded-lg px-3 py-1.5 text-xs transition-colors ml-2',
                      hasSelection
                        ? 'bg-accent/10 text-accent font-medium'
                        : 'text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary',
                    )}
                    aria-label="Toggle bulk selection"
                  >
                    <CheckSquare className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </GSAPReveal>
        )}

        {/* Search */}
        {!loading && (summary?.total ?? 0) > 0 && (<>
          <div className="relative mb-4">
            {transitioning && debouncedQuery ? (
              <Loader2 className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-content-tertiary animate-spin" />
            ) : (
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-content-tertiary" />
            )}
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              ref={searchInputRef}
              placeholder="Search policies by name or repo..."
              className="w-full h-9 pl-9 pr-8 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
            />
            {query ? (
              <button
                onClick={() => { setQuery(''); setPage(1); }}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-content-tertiary hover:text-content-secondary"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : !searchFocused ? (
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-content-tertiary border border-edge rounded px-1 py-0.5 font-mono">
                /
              </span>
            ) : null}
          </div>
          {debouncedQuery && !transitioning && (
            <p className="text-2xs text-content-tertiary mt-1.5 mb-1">
              {total} {total === 1 ? 'policy' : 'policies'} found
            </p>
          )}
        </>)}

        {/* Bulk Action Bar — moved to fixed floating bar below */}

        {/* Search No-Results State */}
        {!loading && policies.length === 0 && (summary?.total ?? 0) > 0 && (debouncedQuery || filter !== 'all') && (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-surface-secondary mb-4">
              <Search className="h-5 w-5 text-content-tertiary" />
            </div>
            <p className="text-sm text-content-secondary mb-1">
              {debouncedQuery ? `No policies match "${debouncedQuery}"` : 'No policies match this filter'}
            </p>
            <p className="text-xs text-content-tertiary mb-4">Try a different search term or clear filters</p>
            <Button variant="secondary" size="sm" onClick={() => { setQuery(''); setFilter('all'); setPage(1); }}>
              Clear search
            </Button>
          </div>
        )}

        {/* Attention filter all-clear */}
        {!loading && policies.length === 0 && filter === 'attention' && !debouncedQuery && (summary?.total ?? 0) > 0 && (
          <div className="text-center py-12">
            <p className="text-sm text-content-secondary">All clear</p>
            <p className="text-xs text-content-tertiary mt-1">No policies need attention right now.</p>
          </div>
        )}

        <DataFreshness
          lastSuccessAt={healthLastSuccess}
          isStale={healthStale}
          isWarning={healthWarning}
          isFetching={healthFetching}
          onRetry={refreshHealth}
          className="mb-2"
        />

        {/* Policy Card Grid */}
        {!loading && policies.length > 0 && (
          <div className="relative" aria-busy={transitioning || healthFetching} aria-label="Policies list region">
            {visibleTransition && !reducedMotion && (
              <div className="absolute top-0 left-0 right-0 h-[2px] overflow-hidden z-10">
                <motion.div
                  className="h-full bg-accent/60 rounded-full"
                  initial={{ width: '0%', x: '0%' }}
                  animate={{ width: '60%', x: '30%' }}
                  transition={{ duration: 2, ease: [0.4, 0, 0.2, 1] }}
                />
              </div>
            )}
            {visibleTransition && reducedMotion && (
              <div className="h-[2px] w-full bg-accent/40 rounded-full" />
            )}
            <div className={cn(
              'transition-opacity duration-200',
              visibleTransition && 'opacity-70 pointer-events-none',
            )}>
              <GSAPStagger
                key={`${page}-${filter}-${debouncedQuery}`}
                stagger={0.05}
                from={{ opacity: 0, y: 12 }}
                to={{ opacity: 1, y: 0 }}
              >
                <div role="list" aria-label="Policies" className="grid grid-cols-1 gap-3">
                  <AnimatePresence mode="popLayout">
                    {policies.map((policy) => {
                      const health = healthMap.get(policy.id)!;
                      return (
                        <motion.div
                          key={policy.id}
                          layout
                          initial={{ opacity: 0, y: 4 }}
                          animate={{
                            opacity: failedPolicyIds.has(policy.id) ? 0.6 : 1,
                            y: 0,
                            scale: failedPolicyIds.has(policy.id) ? 0.98 : 1,
                            transition: { duration: 0.2 },
                          }}
                          exit={
                            reducedMotion
                              ? { opacity: 0 }
                              : deletingIds.has(policy.id)
                                ? {
                                    opacity: 0,
                                    y: 40,
                                    scale: 0.92,
                                    transition: {
                                      duration: 0.35,
                                      delay: Math.min(deletingArray.indexOf(policy.id) * 0.03, 0.45),
                                      ease: [0.6, 0, 0.9, 0.4] as const,
                                    },
                                  }
                                : { opacity: 0, scale: 0.98, transition: { duration: 0.15, ease: 'easeIn' } }
                          }
                          transition={{ layout: { duration: 0.2, ease: 'easeInOut' } }}
                        >
                          <div className={cn(
                            'flex items-start gap-2',
                            shakingId === policy.id && 'animate-shake',
                          )}>
                            {hasSelection && (
                              <input
                                type="checkbox"
                                checked={selectedIds.has(policy.id)}
                                onChange={() => toggleSelect(policy.id)}
                                className="mt-5 rounded"
                                aria-label={`Select ${policy.name}`}
                              />
                            )}
                            <div className="flex-1 group">
                              <PolicyCard
                                policy={policy}
                                health={health}
                                confidence={confidenceMap.get(policy.id) ?? undefined}
                                selected={selectedIds.has(policy.id)}
                                onClick={() => router.push(`/policies/${policy.id}`)}
                                onToggle={() => handleToggle(policy)}
                                onDelete={() => setDeleteTarget(policy)}
                                onDuplicate={() => handleDuplicate(policy)}
                              />
                              <RuleConfigStatus ruleId={policy.id} />
                              {toggleError?.id === policy.id && (
                                <InlineError
                                  message={toggleError.message}
                                  onRetry={() => handleToggle(policy)}
                                  compact
                                  visible
                                  className="mt-1"
                                />
                              )}
                            </div>
                          </div>
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                </div>
              </GSAPStagger>
            </div>
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <nav
            className={cn(
              'flex items-center justify-between mt-6 pt-4 border-t border-edge/50',
              hasSelection && 'pb-16',
            )}
            aria-label="Pagination"
          >
            <motion.span
              key={total}
              initial={reducedMotion ? undefined : { scale: 1.05, color: 'var(--accent)' }}
              animate={{ scale: 1, color: 'var(--content-tertiary)' }}
              transition={{ duration: 0.4, ease: 'easeOut' }}
              className="text-xs text-content-tertiary tabular-nums"
            >
              {(page - 1) * PAGE_SIZE + 1}&ndash;{Math.min(page * PAGE_SIZE, total)} of {total}
            </motion.span>

            <div className="flex items-center gap-1.5">
              <Tooltip content="Previous page ([)">
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                  aria-label="Previous page"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </Button>
              </Tooltip>
              <span className="text-xs text-content-secondary tabular-nums min-w-[3ch] text-center">{page}</span>
              <span className="text-xs text-content-tertiary">/</span>
              <span className="text-xs text-content-tertiary tabular-nums min-w-[3ch] text-center">{totalPages}</span>
              <Tooltip content="Next page (])">
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  aria-label="Next page"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </Tooltip>
            </div>
          </nav>
        )}

        {/* aria-live region for filter/search announcements */}
        <div className="sr-only" aria-live="polite">
          {!loading && !transitioning && total > 0 &&
            `Showing ${(page - 1) * PAGE_SIZE + 1} to ${Math.min(page * PAGE_SIZE, total)} of ${total} policies${filter !== 'all' ? `, filtered by ${filter}` : ''}`}
          {!loading && !transitioning && total === 0 && debouncedQuery &&
            `No policies found for "${debouncedQuery}"`}
        </div>
      </div>

      {/* Floating Bulk Action Bar */}
      <AnimatePresence>
        {hasSelection && (
          <motion.div
            initial={{ y: 20, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 20, opacity: 0 }}
            transition={{ type: 'spring', damping: 25, stiffness: 400 }}
            className="fixed bottom-6 left-1/2 z-40 flex max-w-lg -translate-x-1/2 items-center gap-3 rounded-xl border border-edge bg-surface-secondary px-5 py-3 shadow-lg"
            aria-live="assertive"
          >
            <label className="flex items-center gap-2 text-xs text-content-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={selectedIds.size === policies.length}
                ref={(el) => { if (el) el.indeterminate = selectedIds.size > 0 && selectedIds.size < policies.length; }}
                onChange={toggleSelectAll}
                className="rounded"
                aria-label={`Select all, ${selectedIds.size} selected`}
                disabled={bulkActionInFlight}
              />
              {bulkActionInFlight ? `Processing ${selectedIds.size} policies...` : `${selectedIds.size} selected${query ? ' (filtered)' : ''}`}
            </label>
            <div className="h-4 w-px bg-edge" />
            <Button size="xs" variant="secondary" onClick={() => handleBulkAction('activate')} disabled={bulkActionInFlight}>
              {bulkActionInFlight ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Activate'}
            </Button>
            <Button size="xs" variant="secondary" onClick={() => handleBulkAction('deactivate')} disabled={bulkActionInFlight}>
              {bulkActionInFlight ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Pause'}
            </Button>
            {canDeleteRule() ? (
              <Button size="xs" variant="danger" onClick={() => setBulkDeleteConfirm(true)}>Delete</Button>
            ) : (
              <Tooltip content="Admin or owner role required">
                <span className="inline-flex cursor-not-allowed">
                  <Button size="xs" variant="danger" disabled aria-disabled="true">Delete</Button>
                </span>
              </Tooltip>
            )}
            <Button size="xs" variant="ghost" onClick={() => setSelectedIds(new Set())}>Cancel</Button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Single Delete Confirmation */}
      <ConfirmationModal
        open={!!deleteTarget}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
        title={`Delete "${deleteTarget?.name}"?`}
        description="This removes the policy and all its check history. Active policies will stop evaluating immediately."
        confirming={deleting}
        icon={<Shield className="h-5 w-5 text-danger" />}
      />

      {/* Bulk Delete Confirmation */}
      <ConfirmationModal
        open={bulkDeleteConfirm}
        onConfirm={handleBulkDelete}
        onCancel={() => setBulkDeleteConfirm(false)}
        title={`Delete ${selectedIds.size} policies?`}
        description={
          <div className="space-y-3">
            <p className="text-sm text-content-secondary">
              This cannot be undone. {selectedIds.size} policies and their evaluation history will be permanently removed.
              Deletion begins immediately once confirmed and cannot be cancelled.
            </p>
            {(() => {
              const selected = policies.filter((p) => selectedIds.has(p.id));
              const visible = selected.slice(0, 5);
              const remaining = selected.length - visible.length;
              const activeCount = selected.filter((p) => p.isActive).length;
              return (
                <>
                  <ul className="max-h-60 overflow-y-auto space-y-1.5 rounded-lg border border-edge bg-surface-primary/50 p-3">
                    {visible.map((p) => (
                      <li key={p.id} className="flex items-center gap-2 text-xs">
                        <span
                          className={cn(
                            'h-1.5 w-1.5 shrink-0 rounded-full',
                            p.isActive ? 'bg-success' : 'bg-content-tertiary',
                          )}
                        />
                        <span className="break-words text-content-primary">{p.name}</span>
                        {p.isActive && (
                          <span className="ml-auto shrink-0 rounded bg-warning/10 px-1.5 py-0.5 text-[10px] font-medium text-warning">
                            Active
                          </span>
                        )}
                      </li>
                    ))}
                    {remaining > 0 && (
                      <li className="text-xs text-content-tertiary pt-1">
                        and {remaining} more {remaining === 1 ? 'policy' : 'policies'}
                      </li>
                    )}
                  </ul>
                  {activeCount > 0 && (
                    <p className="text-xs text-warning">
                      {activeCount} active {activeCount === 1 ? 'policy' : 'policies'} will stop enforcing immediately.
                    </p>
                  )}
                </>
              );
            })()}
          </div>
        }
        confirming={bulkDeleting}
        confirmLabel={`Delete ${selectedIds.size} policies`}
        confirmingLabel="Deleting..."
        icon={<Shield className="h-5 w-5 text-danger" />}
        typeToConfirm={selectedIds.size >= 3 ? 'permanently delete' : undefined}
      />

      {/* Keyboard Help */}
      <KeyboardHelp
        open={showKeyboardHelp}
        onClose={() => setShowKeyboardHelp(false)}
        groups={[
          {
            title: 'Policies list',
            shortcuts: [
              { keys: 'n', label: 'Create new policy' },
              { keys: '/', label: 'Focus search' },
              { keys: '[ / ]', label: 'Navigate pages' },
              { keys: 'Shift + A', label: 'Select all policies' },
              { keys: 'Del', label: 'Delete selected (admin/owner only)' },
              { keys: 'Esc', label: 'Clear selection or search' },
              { keys: '?', label: 'Toggle keyboard help' },
            ],
          },
          {
            title: 'Policy detail',
            shortcuts: [
              { keys: 'Shift + E', label: 'Edit policy' },
              { keys: 'Shift + D', label: 'Toggle active/paused' },
              { keys: 't', label: 'Test against recent PRs' },
              { keys: '1 - 4', label: 'Switch tabs' },
            ],
          },
          {
            title: 'Global',
            shortcuts: [
              { keys: '⌘ + K', label: 'Open command palette' },
            ],
          },
        ]}
      />
    </PageTransition>
    </ValidationWarningsProvider>
  );
}
