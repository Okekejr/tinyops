'use client';

import { useState, useEffect, useRef, useCallback, useMemo, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { Check, AlertTriangle, ChevronDown, Trash2, X, TimerOff } from 'lucide-react';
import Link from 'next/link';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { useSession } from 'next-auth/react';
import { toast } from 'sonner';
import { PageTransition } from '@/components/ui/motion';
import { PageHeader } from '@/components/ui/page-header';
import { Tabs } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { Button } from '@/components/ui/button';
import { ApprovalCard } from '@/components/approvals/approval-card';
import { ShortcutBar } from '@/components/approvals/shortcut-bar';
import { ShortcutHelp } from '@/components/approvals/shortcut-help';
import { usePoll } from '@/hooks/use-poll';
import { StaleDataBanner } from '@/components/ui/stale-indicator';
import { usePermissions } from '@/hooks/use-permissions';
import { useApprovalShortcuts } from '@/hooks/use-approval-shortcuts';
import { apiClient, ApiError } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { InlineError } from '@/components/ui/inline-error';
import { GhostData } from '@/components/ui/ghost-data';
import { RetryButton } from '@/components/approvals/retry-button';
import { formatError } from '@/lib/format-error';
import { cn } from '@/lib/utils';
import { safeLocalStorage } from '@/lib/safe-storage';
import type { ApprovalSummary, TeamMember } from '@tinyops/shared';

type PollData = { data: ApprovalSummary[]; page: number; pageSize: number; total?: number; totalPages?: number };

const HISTORY_PAGE_SIZE = 25;

export default function ApprovalsPage() {
  return (
    <Suspense fallback={null}>
      <ApprovalsContent />
    </Suspense>
  );
}

function ApprovalsContent() {
  const router = useRouter();
  const prefersReducedMotion = useReducedMotion();
  const permissions = usePermissions();
  const canApprove = permissions.canApprove ?? false;
  const { data: session } = useSession();
  const currentUserId = (session as { user?: { id?: string } })?.user?.id;

  const [activeIndex, setActiveIndex] = useState(0);
  const [hasInteracted, setHasInteracted] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [confirmingDenyId, setConfirmingDenyId] = useState<string | null>(null);
  const [denyCountdown, setDenyCountdown] = useState(0);
  const [announcement, setAnnouncement] = useState('');
  const [rolledBackIds, setRolledBackIds] = useState<Set<string>>(new Set());
  const [lastInputMethod, setLastInputMethod] = useState<'keyboard' | 'mouse'>('keyboard');
  const [members, setMembers] = useState<Map<string, string>>(new Map());
  const [membersError, setMembersError] = useState(false);
  const [membersRetrying, setMembersRetrying] = useState(false);
  const [confirmUnverifiedApproval, setConfirmUnverifiedApproval] = useState<string | null>(null);

  const searchParams = useSearchParams();
  const initialTab = searchParams.get('tab') === 'history' ? 'history' : 'pending';
  const statusFilter = searchParams.get('status');
  const [activeTab, setActiveTab] = useState<'pending' | 'history'>(initialTab);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [history, setHistory] = useState<ApprovalSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [historyPage, setHistoryPage] = useState(1);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [historyTotals, setHistoryTotals] = useState<Record<string, number | null>>({});
  const [selectedApprovalIds, setSelectedApprovalIds] = useState<Set<string>>(new Set());
  const [batchDenyTarget, setBatchDenyTarget] = useState<ApprovalSummary[] | null>(null);
  const [contextOpenId, setContextOpenId] = useState<string | null>(null);

  const actionInFlightRef = useRef(false);
  const batchInFlightRef = useRef(false);
  const [batchProcessing, setBatchProcessing] = useState(false);
  const confirmTimeoutRef = useRef<NodeJS.Timeout>();
  const countdownIntervalRef = useRef<NodeJS.Timeout>();
  const skipNextPollRef = useRef(false);
  const currentDataRef = useRef<ApprovalSummary[]>([]);
  const prevDataLengthRef = useRef(0);
  const listRef = useRef<HTMLUListElement>(null);
  const cardRefs = useRef<Map<string, HTMLLIElement>>(new Map());

  const fetchApprovals = useCallback(async (): Promise<PollData> => {
    if (typeof document !== 'undefined' && document.hidden) {
      return { data: currentDataRef.current, page: 1, pageSize: 20 };
    }
    if (skipNextPollRef.current) {
      skipNextPollRef.current = false;
      return { data: currentDataRef.current, page: 1, pageSize: 20 };
    }
    return apiClient.getApprovals('pending');
  }, []);

  const { data, loading, setData, error, refresh, isStale, lastSuccessAt } = usePoll<PollData>(fetchApprovals, 15000);
  const approvals = useMemo(() => {
    const raw = data?.data ?? [];
    const now = Date.now();
    return [...raw]
      .filter((a) => new Date(a.expiresAt).getTime() > now)
      .sort((a, b) =>
        new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime()
      );
  }, [data]);

  useEffect(() => {
    currentDataRef.current = approvals;
  }, [approvals]);

  useEffect(() => {
    const currentLength = approvals.length;
    if (prevDataLengthRef.current === 0 && currentLength > 0) {
      setHasInteracted(false);
    }
    prevDataLengthRef.current = currentLength;
  }, [approvals.length]);

  useEffect(() => {
    apiClient.getTeamMembers()
      .then((res) => {
        const map = new Map<string, string>();
        res.data.forEach((member) => map.set(member.userId, member.name ?? member.email));
        setMembers(map);
        setMembersError(false);
      })
      .catch((e) => { console.error(e); setMembersError(true); });
  }, []);

  const retryMembers = useCallback(async () => {
    setMembersRetrying(true);
    try {
      const res = await apiClient.getTeamMembers();
      const map = new Map<string, string>();
      res.data.forEach((member) => map.set(member.userId, member.name ?? member.email));
      setMembers(map);
      setMembersError(false);
      toast.success('Team directory loaded');
      return map;
    } catch (e) {
      setMembersError(true);
      showErrorToast(e);
      return undefined;
    } finally {
      setMembersRetrying(false);
    }
  }, []);

  useEffect(() => {
    return () => {
      clearTimeout(confirmTimeoutRef.current);
      clearInterval(countdownIntervalRef.current);
    };
  }, []);

  useEffect(() => {
    if (!loading && approvals.length > 0) {
      listRef.current?.focus();
    }
  }, [loading, approvals.length]);

  const hasData = approvals.length > 0;
  useEffect(() => {
    if (!hasData) return;
    const key = 'tinyops:approvals-shortcuts-seen';
    if (safeLocalStorage.getItem(key)) return;
    const timer = setTimeout(() => {
      toast('Pro tip: Use keyboard shortcuts to process approvals faster. Press ? for help.', { duration: 6000 });
      safeLocalStorage.setItem(key, '1');
    }, 1500);
    return () => clearTimeout(timer);
  }, [hasData]);

  useEffect(() => {
    const handler = () => setLastInputMethod('mouse');
    window.addEventListener('pointerdown', handler);
    return () => window.removeEventListener('pointerdown', handler);
  }, []);

  useEffect(() => {
    if (activeTab !== 'history') return;
    setHistoryLoading(true);
    setHistoryError(false);
    Promise.all([
      apiClient.getApprovals('approved', { page: historyPage, pageSize: HISTORY_PAGE_SIZE }),
      apiClient.getApprovals('denied', { page: historyPage, pageSize: HISTORY_PAGE_SIZE }),
      apiClient.getApprovals('expired', { page: historyPage, pageSize: HISTORY_PAGE_SIZE }),
      apiClient.getApprovals('approved_execution_failed', { page: historyPage, pageSize: HISTORY_PAGE_SIZE }),
      apiClient.getApprovals('cancelled', { page: historyPage, pageSize: HISTORY_PAGE_SIZE }),
    ]).then(([approved, denied, expired, executionFailed, cancelled]) => {
      const all = [
        ...(approved.data ?? []),
        ...(denied.data ?? []),
        ...(expired.data ?? []),
        ...(executionFailed.data ?? []),
        ...(cancelled.data ?? []),
      ].sort((a, b) => {
          const bDate = new Date(b.resolvedAt ?? b.createdAt ?? 0).getTime();
          const aDate = new Date(a.resolvedAt ?? a.createdAt ?? 0).getTime();
          return bDate - aDate;
        });
      setHistory((prev) => historyPage === 1 ? all : [...prev, ...all]);
      const sources = [approved, denied, expired, executionFailed, cancelled];
      const statuses = ['approved', 'denied', 'expired', 'approved_execution_failed', 'cancelled'];
      const totals: Record<string, number | null> = {};
      sources.forEach((s, i) => { totals[statuses[i]] = s.total ?? null; });
      setHistoryTotals(totals);
      const hasMore = sources.some((s) =>
        s.totalPages ? historyPage < s.totalPages : s.data.length >= HISTORY_PAGE_SIZE,
      );
      setHasMoreHistory(hasMore);
    }).catch(() => setHistoryError(true))
    .finally(() => setHistoryLoading(false));
  }, [activeTab, historyPage]);

  useEffect(() => {
    if (batchInFlightRef.current) return;
    const currentIds = new Set(approvals.map((a) => a.id));
    setSelectedApprovalIds((prev) => {
      const pruned = new Set([...prev].filter((id) => currentIds.has(id)));
      return pruned.size === prev.size ? prev : pruned;
    });
  }, [approvals]);

  const handleBatchApprove = useCallback(async () => {
    if (batchInFlightRef.current) return;
    const ids = Array.from(selectedApprovalIds);
    if (ids.length === 0) return;
    batchInFlightRef.current = true;
    setBatchProcessing(true);
    skipNextPollRef.current = true;
    try {
      const results = await Promise.allSettled(
        ids.map((id) => apiClient.approveRequest(id)),
      );
      const fulfilled = results.filter(
        (r): r is PromiseFulfilledResult<ApprovalSummary> => r.status === 'fulfilled',
      );
      const rejected = results.filter((r) => r.status === 'rejected');
      const executionFailed = fulfilled.filter(
        (r) => r.value.status === 'approved_execution_failed',
      );
      const succeeded = fulfilled.length - executionFailed.length;

      const failedIds = new Set<string>();
      results.forEach((r, i) => {
        if (r.status === 'rejected') {
          failedIds.add(ids[i]);
        } else if (r.status === 'fulfilled' && r.value.status === 'approved_execution_failed') {
          failedIds.add(ids[i]);
        }
      });

      if (executionFailed.length > 0) {
        toast.warning(
          `${succeeded} approved, ${executionFailed.length} action${executionFailed.length > 1 ? 's' : ''} failed`,
          { duration: Infinity, action: { label: 'View failed', onClick: () => setActiveTab('history') } },
        );
      } else if (rejected.length > 0) {
        toast.error(`${succeeded} approved, ${rejected.length} failed — failed items remain selected`);
      } else {
        toast.success(`${succeeded} approval${succeeded !== 1 ? 's' : ''} approved`);
      }

      setSelectedApprovalIds(failedIds.size > 0 ? failedIds : new Set());
    } finally {
      batchInFlightRef.current = false;
      setBatchProcessing(false);
      skipNextPollRef.current = false;
      refresh();
    }
  }, [selectedApprovalIds, refresh]);

  const handleBatchDeny = useCallback(async () => {
    if (batchInFlightRef.current) return;
    if (!batchDenyTarget) return;
    batchInFlightRef.current = true;
    setBatchProcessing(true);
    skipNextPollRef.current = true;
    try {
      const results = await Promise.allSettled(
        batchDenyTarget.map((a) => apiClient.denyRequest(a.id)),
      );
      const succeeded = results.filter((r) => r.status === 'fulfilled').length;
      const failed = results.filter((r) => r.status === 'rejected').length;
      if (failed === 0) {
        toast.success(`${succeeded} approval${succeeded !== 1 ? 's' : ''} denied`);
        setSelectedApprovalIds(new Set());
      } else {
        toast.error(`${succeeded} denied, ${failed} failed.`);
        const failedIndices = results
          .map((r, i) => r.status === 'rejected' ? batchDenyTarget[i]?.id : null)
          .filter(Boolean) as string[];
        setSelectedApprovalIds(new Set(failedIndices));
      }
      setBatchDenyTarget(null);
    } finally {
      batchInFlightRef.current = false;
      setBatchProcessing(false);
      skipNextPollRef.current = false;
      refresh();
    }
  }, [batchDenyTarget, refresh]);

  const clearDenyState = useCallback(() => {
    clearTimeout(confirmTimeoutRef.current);
    clearInterval(countdownIntervalRef.current);
    setConfirmingDenyId(null);
    setDenyCountdown(0);
  }, []);

  const handleCardSelect = useCallback((index: number) => {
    setHasInteracted(true);
    setLastInputMethod('mouse');
    if (activeIndex !== index) clearDenyState();
    setActiveIndex(index);
  }, [activeIndex, clearDenyState]);

  const handleApprove = useCallback(async () => {
    if (actionInFlightRef.current || approvals.length === 0) return;
    const approval = approvals[activeIndex];
    if (!approval) return;

    if (membersError && !members.get(approval.requestedBy)) {
      setConfirmUnverifiedApproval(approval.id);
      return;
    }

    actionInFlightRef.current = true;
    clearDenyState();

    const index = activeIndex;
    const removed = approval;
    const filtered = approvals.filter(a => a.id !== removed.id);

    setData({ data: filtered, page: 1, pageSize: 20 });
    setActiveIndex(prev => Math.min(prev, Math.max(0, filtered.length - 1)));
    skipNextPollRef.current = true;

    const nextName = filtered.length > 0
      ? filtered[Math.min(index, filtered.length - 1)]?.ruleSnapshot?.name
      : null;
    setAnnouncement(`Approved. ${nextName ? `Showing: ${nextName}` : 'Queue empty.'}`);

    try {
      const result = await apiClient.approveRequest(removed.id);
      if (result.status === 'approved_execution_failed') {
        toast.warning('Approved, but the action failed to execute.', {
          description: 'You can retry from the history tab.',
        });
      } else {
        toast.success(`"${removed.ruleSnapshot?.name || 'Request'}" approved`);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes('expired') || msg.includes('not pending')) {
        toast.info('This approval expired before your action could be processed.');
        skipNextPollRef.current = false;
        refresh();
        actionInFlightRef.current = false;
        return;
      }
      setData(prev => {
        if (!prev) return prev;
        const copy = [...prev.data];
        copy.splice(index, 0, removed);
        return { ...prev, data: copy };
      });
      setActiveIndex(index);
      setRolledBackIds(prev => new Set(prev).add(removed.id));
      showErrorToast(e);
      setTimeout(() => {
        setRolledBackIds(prev => {
          const next = new Set(prev);
          next.delete(removed.id);
          return next;
        });
      }, 2000);
    } finally {
      actionInFlightRef.current = false;
    }
  }, [approvals, activeIndex, setData, clearDenyState, refresh, membersError, members]);

  const executeDeny = useCallback(async (approvalId: string) => {
    const index = approvals.findIndex(a => a.id === approvalId);
    const removed = approvals[index];
    if (!removed) return;

    const filtered = approvals.filter(a => a.id !== approvalId);
    setData({ data: filtered, page: 1, pageSize: 20 });
    setActiveIndex(prev => Math.min(prev, Math.max(0, filtered.length - 1)));
    skipNextPollRef.current = true;

    setAnnouncement(`Denied. ${filtered.length > 0 ? `Showing: ${filtered[Math.min(index, filtered.length - 1)]?.ruleSnapshot?.name}` : 'Queue empty.'}`);

    try {
      await apiClient.denyRequest(approvalId);
      toast.success(`"${removed.ruleSnapshot?.name || 'Request'}" denied`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes('expired') || msg.includes('not pending')) {
        toast.info('This approval expired before your action could be processed.');
        skipNextPollRef.current = false;
        refresh();
        actionInFlightRef.current = false;
        return;
      }
      setData(prev => {
        if (!prev) return prev;
        const copy = [...prev.data];
        copy.splice(index, 0, removed);
        return { ...prev, data: copy };
      });
      setActiveIndex(index);
      setRolledBackIds(prev => new Set(prev).add(removed.id));
      showErrorToast(e);
      setTimeout(() => {
        setRolledBackIds(prev => {
          const next = new Set(prev);
          next.delete(removed.id);
          return next;
        });
      }, 2000);
    } finally {
      actionInFlightRef.current = false;
    }
  }, [approvals, setData, refresh]);

  const handleDeny = useCallback(() => {
    if (actionInFlightRef.current || approvals.length === 0) return;
    const approval = approvals[activeIndex];
    if (!approval) return;

    if (confirmingDenyId === approval.id) {
      actionInFlightRef.current = true;
      clearDenyState();
      executeDeny(approval.id);
    } else {
      setConfirmingDenyId(approval.id);
      setDenyCountdown(3);
      const countdownInterval = setInterval(() => {
        setDenyCountdown(prev => prev - 1);
      }, 1000);
      confirmTimeoutRef.current = setTimeout(() => {
        clearInterval(countdownInterval);
        setConfirmingDenyId(null);
        setDenyCountdown(0);
      }, 3000);
      countdownIntervalRef.current = countdownInterval;
    }
  }, [approvals, activeIndex, confirmingDenyId, executeDeny, clearDenyState]);

  const handleNext = useCallback(() => {
    setHasInteracted(true);
    setLastInputMethod('keyboard');
    clearDenyState();
    setActiveIndex(prev => {
      const next = Math.min(prev + 1, approvals.length - 1);
      const targetId = approvals[next]?.id;
      if (targetId) {
        requestAnimationFrame(() => {
          cardRefs.current.get(targetId)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        });
      }
      return next;
    });
  }, [approvals, clearDenyState]);

  const handlePrevious = useCallback(() => {
    setHasInteracted(true);
    setLastInputMethod('keyboard');
    clearDenyState();
    setActiveIndex(prev => {
      const next = Math.max(prev - 1, 0);
      const targetId = approvals[next]?.id;
      if (targetId) {
        requestAnimationFrame(() => {
          cardRefs.current.get(targetId)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        });
      }
      return next;
    });
  }, [approvals, clearDenyState]);

  const handleHelp = useCallback(() => {
    setIsHelpOpen(prev => !prev);
  }, []);

  const handleEscape = useCallback(() => {
    if (confirmingDenyId) {
      clearDenyState();
    }
  }, [confirmingDenyId, clearDenyState]);

  const guardedApprove = useCallback(() => {
    if (!hasInteracted) return;
    handleApprove();
  }, [hasInteracted, handleApprove]);

  const guardedDeny = useCallback(() => {
    if (!hasInteracted) return;
    handleDeny();
  }, [hasInteracted, handleDeny]);

  const handleContext = useCallback(() => {
    if (approvals.length === 0) return;
    const current = approvals[activeIndex];
    if (!current) return;
    setContextOpenId((prev) => prev === current.id ? null : current.id);
  }, [approvals, activeIndex]);

  const handleCancelApproval = useCallback(async () => {
    if (actionInFlightRef.current || approvals.length === 0) return;
    const approval = approvals[activeIndex];
    if (!approval) return;

    actionInFlightRef.current = true;
    const index = activeIndex;
    const removed = approval;
    const filtered = approvals.filter(a => a.id !== removed.id);

    setData({ data: filtered, page: 1, pageSize: 20 });
    setActiveIndex(prev => Math.min(prev, Math.max(0, filtered.length - 1)));
    skipNextPollRef.current = true;

    try {
      await apiClient.cancelApproval(removed.id);
      toast.success('Request withdrawn');
    } catch (e) {
      setData(prev => {
        if (!prev) return prev;
        const copy = [...prev.data];
        copy.splice(index, 0, removed);
        return { ...prev, data: copy };
      });
      setActiveIndex(index);
      showErrorToast(e);
    } finally {
      actionInFlightRef.current = false;
    }
  }, [approvals, activeIndex, setData]);

  useApprovalShortcuts({
    enabled: canApprove && !isHelpOpen,
    onApprove: guardedApprove,
    onDeny: guardedDeny,
    onNext: handleNext,
    onPrevious: handlePrevious,
    onHelp: handleHelp,
    onEscape: handleEscape,
    onContext: handleContext,
  });

  const exitAnimation = prefersReducedMotion
    ? { opacity: 0 }
    : { opacity: 0, y: -4 };

  const confirmText = lastInputMethod === 'keyboard' ? 'Press D to confirm' : 'Click again to confirm';

  const isBatchSelecting = selectedApprovalIds.size > 0;

  const hasUrgent = useMemo(() =>
    canApprove && approvals.some((a) => {
      const timeLeft = new Date(a.expiresAt).getTime() - Date.now();
      return timeLeft > 0 && timeLeft < 1_800_000;
    }),
  [approvals, canApprove]);

  const chipCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const item of history) {
      counts[item.status] = (counts[item.status] ?? 0) + 1;
    }
    return counts;
  }, [history]);

  const hasExactTotals = Object.values(historyTotals).some((v) => v !== null);

  const filteredHistory = statusFilter
    ? history.filter((a) => a.status === statusFilter)
    : history;

  const historyDecisionBadge = (status: string) => {
    if (status === 'approved') return <Badge variant="success">Approved</Badge>;
    if (status === 'approved_execution_failed')
      return <Badge variant="warning">Action failed</Badge>;
    if (status === 'denied') return <Badge variant="danger">Denied</Badge>;
    if (status === 'expired') return <Badge variant="default">Expired</Badge>;
    if (status === 'cancelled') return <Badge variant="default">Cancelled</Badge>;
    return <Badge variant="default">{status}</Badge>;
  };

  return (
    <PageTransition>
      <div>
        <PageHeader
          title="Approvals"
          subtitle="Review and process approval requests"
          actions={
            <div className="flex items-center gap-2">
              <InfoTooltip text="Approvals expire after the configured timeout. To prevent bottlenecks, consider adding multiple admins to your team." />
              <Button variant="ghost" size="sm" onClick={handleHelp} className="hidden sm:flex">
                ? Shortcuts
              </Button>
            </div>
          }
        />

        <Tabs
          variant="underline"
          size="sm"
          tabs={[
            { id: 'pending', label: (
              <span className="flex items-center gap-1">
                Pending
                <span className="tabular-nums">({approvals.length})</span>
                {hasUrgent && (
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-400" role="status" aria-label="Urgent approvals pending" />
                )}
              </span>
            ) },
            { id: 'history', label: 'History' },
          ]}
          activeTab={activeTab}
          onTabChange={(tab) => setActiveTab(tab as 'pending' | 'history')}
        >
          {activeTab === 'pending' && (
            <>
              <StaleDataBanner visible={isStale} onRetry={refresh} context="Pending approvals" lastSuccessAt={lastSuccessAt} />

              {membersError && (
                <InlineError
                  compact
                  message="Cannot verify who requested these approvals. Retry loading team directory before approving."
                  onRetry={async () => { await retryMembers(); }}
                  retrying={membersRetrying}
                  className="mb-4"
                />
              )}

              {!canApprove && approvals.length > 0 && (
                <div className="rounded-lg border border-edge bg-surface-secondary/30 px-4 py-3 mb-4">
                  <p className="text-xs text-content-tertiary">
                    You can view pending approvals but only admins and owners can approve or deny requests.
                  </p>
                </div>
              )}

              {loading && !data && (
                <div className="space-y-3">
                  {[1, 2, 3].map(i => (
                    <div key={i} className="rounded-xl border border-edge p-5 bg-surface-secondary/30 animate-pulse">
                      <div className="h-4 w-48 bg-surface-tertiary rounded mb-2" />
                      <div className="h-3 w-32 bg-surface-tertiary rounded" />
                    </div>
                  ))}
                </div>
              )}

              {!!error && !data && (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <AlertTriangle className="h-8 w-8 text-warning mb-3" />
                  <p className="text-sm font-medium text-content-primary">Could not load approvals</p>
                  <Button variant="ghost" size="sm" onClick={refresh} className="mt-3">
                    Retry
                  </Button>
                </div>
              )}

              {!loading && approvals.length === 0 && data && (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <Check className="h-8 w-8 text-success mb-3" />
                  <p className="text-sm font-medium text-content-primary">All caught up</p>
                  <p className="text-xs text-content-tertiary mt-1">No pending approvals right now</p>
                  <div className="flex items-center gap-3 mt-4">
                    <Button variant="ghost" size="sm" onClick={() => setActiveTab('history')}>
                      View history
                    </Button>
                    <Link href="/logs">
                      <Button variant="ghost" size="sm">
                        View activity
                      </Button>
                    </Link>
                  </div>
                </div>
              )}

              {approvals.length > 0 && (
                <>
                  {approvals.length >= 3 && canApprove && (
                    <div className="flex items-center gap-3 mb-3">
                      <button
                        type="button"
                        onClick={() => {
                          if (selectedApprovalIds.size === approvals.length) {
                            setSelectedApprovalIds(new Set());
                          } else {
                            setSelectedApprovalIds(new Set(approvals.map((a) => a.id)));
                          }
                        }}
                        className="text-xs text-content-secondary hover:text-accent transition-colors"
                      >
                        {selectedApprovalIds.size === approvals.length ? 'Deselect all' : 'Select all'}
                      </button>
                      {selectedApprovalIds.size > 0 && (
                        <span className="text-xs text-content-tertiary">
                          {selectedApprovalIds.size} selected
                        </span>
                      )}
                    </div>
                  )}

                  <ul
                    ref={listRef}
                    tabIndex={0}
                    aria-label="Pending approvals"
                    className={cn('space-y-3 outline-none focus-visible:ring-2 focus-visible:ring-accent/50 rounded-xl', isBatchSelecting && 'pb-20')}
                  >
                    <AnimatePresence mode="popLayout">
                      {approvals.map((approval, i) => {
                        const isExpired = new Date(approval.expiresAt).getTime() < Date.now();
                        return (
                          <motion.div
                            key={approval.id}
                            layout
                            initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={exitAnimation}
                            transition={{ duration: 0.2, ease: [0.25, 0.46, 0.45, 0.94] }}
                          >
                            <ApprovalCard
                              ref={(el) => {
                                if (el) cardRefs.current.set(approval.id, el);
                                else cardRefs.current.delete(approval.id);
                              }}
                              approval={approval}
                              requesterName={members.get(approval.requestedBy)}
                              isActive={activeIndex === i}
                              isConfirmingDeny={confirmingDenyId === approval.id}
                              denyCountdown={denyCountdown}
                              showShortcuts={hasInteracted && lastInputMethod === 'keyboard'}
                              canApprove={canApprove}
                              isRolledBack={rolledBackIds.has(approval.id)}
                              isExpired={isExpired}
                              confirmText={confirmText}
                              contextOpen={contextOpenId === approval.id}
                              onContextToggle={() => setContextOpenId((prev) => prev === approval.id ? null : approval.id)}
                              currentUserId={currentUserId}
                              onApprove={handleApprove}
                              onDeny={handleDeny}
                              onCancel={handleCancelApproval}
                              onSelect={() => handleCardSelect(i)}
                            />
                          </motion.div>
                        );
                      })}
                    </AnimatePresence>
                  </ul>
                  <ShortcutBar />
                </>
              )}
            </>
          )}

          {activeTab === 'history' && (
            <>
              {historyLoading && history.length === 0 && (
                <div className="space-y-3">
                  {[1, 2, 3].map(i => (
                    <div key={i} className="rounded-xl border border-edge p-5 bg-surface-secondary/30 animate-pulse">
                      <div className="h-4 w-48 bg-surface-tertiary rounded mb-2" />
                      <div className="h-3 w-32 bg-surface-tertiary rounded" />
                    </div>
                  ))}
                </div>
              )}

              {historyError && (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <AlertTriangle className="h-8 w-8 text-warning mb-3" />
                  <p className="text-sm font-medium text-content-primary">Could not load history</p>
                  <Button variant="ghost" size="sm" onClick={() => { setHistoryError(false); setHistoryPage(1); }} className="mt-3">
                    Retry
                  </Button>
                </div>
              )}

              {!historyError && filteredHistory.length === 0 && !historyLoading && (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  {statusFilter === 'expired' ? (
                    <>
                      <div className="h-10 w-10 rounded-xl bg-emerald-500/10 flex items-center justify-center mb-3">
                        <TimerOff className="h-5 w-5 text-emerald-400" />
                      </div>
                      <p className="text-sm font-medium text-content-primary">No expired approvals</p>
                      <p className="text-xs text-content-tertiary mt-1">
                        All requests are being reviewed within the time window.
                      </p>
                    </>
                  ) : (
                    <p className="text-sm text-content-secondary">
                      {statusFilter ? 'No matching approvals' : 'No approval history yet'}
                    </p>
                  )}
                </div>
              )}

              <div role="group" aria-label="Filter by status" className="flex gap-1.5 mb-4 overflow-x-auto scrollbar-hide">
                {[
                  { id: 'all', label: 'All' },
                  { id: 'approved', label: 'Approved', dot: 'bg-emerald-400' },
                  { id: 'denied', label: 'Denied', dot: 'bg-red-400' },
                  { id: 'expired', label: 'Expired', dot: 'bg-amber-400/70' },
                  { id: 'cancelled', label: 'Cancelled', dot: 'bg-content-tertiary' },
                  { id: 'approved_execution_failed', label: 'Failed', dot: 'bg-amber-400' },
                ].map((chip) => {
                  const exactTotal = chip.id === 'all' ? null : (historyTotals[chip.id] ?? null);
                  const count = exactTotal ?? (chip.id === 'all' ? history.length : (chipCounts[chip.id] ?? 0));
                  const isActive = statusFilter === chip.id || (chip.id === 'all' && !statusFilter);
                  return (
                    <button
                      key={chip.id}
                      aria-pressed={isActive}
                      onClick={() => {
                        const newStatus = chip.id === 'all' ? null : chip.id;
                        router.replace(`/approvals?tab=history${newStatus ? `&status=${newStatus}` : ''}`);
                      }}
                      className={cn(
                        'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-2xs font-medium whitespace-nowrap transition-colors',
                        isActive
                          ? 'bg-surface-tertiary text-content-primary'
                          : 'text-content-tertiary hover:text-content-secondary',
                      )}
                    >
                      {'dot' in chip && chip.dot && <span className={cn('h-1.5 w-1.5 rounded-full', chip.dot)} />}
                      {chip.label}
                      {count > 0 && (
                        <span className="text-content-tertiary">
                          ({count}{!hasExactTotals && hasMoreHistory && chip.id !== 'all' ? '+' : ''})
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {filteredHistory.length > 0 && (
                <div className="space-y-2">
                  {filteredHistory.map((item) => (
                    <div key={item.id} className={cn(
                      'rounded-xl border p-4',
                      item.status === 'expired'
                        ? 'border-dashed border-edge/40 bg-surface-secondary/15'
                        : 'border-edge bg-surface-secondary/30',
                    )}>
                      <div className="flex items-start justify-between">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-content-primary">
                              {item.ruleSnapshot?.name ?? 'Unknown rule'}
                            </span>
                            {historyDecisionBadge(item.status)}
                          </div>
                          {item.status === 'expired' && (
                            <p className="text-2xs text-content-tertiary mt-0.5">
                              Closed automatically after 72h without a decision
                            </p>
                          )}
                          <p className="text-xs text-content-tertiary">
                            {item.actionType.replace(/_/g, ' ')}
                            {item.resolvedBy && (
                              <> by <GhostData
                                value={members.get(item.resolvedBy)}
                                fallback={`User ${item.resolvedBy.slice(0, 4)}`}
                                onRetry={membersError ? async () => {
                                  const map = await retryMembers();
                                  return map?.get(item.resolvedBy!);
                                } : undefined}
                              /></>
                            )}
                          </p>
                          {item.status === 'approved_execution_failed' && (
                            <p className="text-2xs text-danger/70 truncate max-w-[300px] mt-0.5" title={item.lastError ?? undefined}>
                              {item.lastError ?? item.ruleSnapshot?.executionError ?? (!item.ruleSnapshot ? 'Rule context was unavailable during execution' : 'Action could not be completed')}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0 ml-4">
                          {['expired', 'denied', 'cancelled'].includes(item.status) && item.ruleId && (
                            <Link href={`/rules/${item.ruleId}?action=request_approval`}>
                              <Button variant="ghost" size="sm" aria-label={`Submit a new approval request for ${item.ruleSnapshot?.name ?? 'this rule'}`}>
                                Re-request
                              </Button>
                            </Link>
                          )}
                          {item.status === 'approved_execution_failed' && (
                            <div className="flex items-center gap-2">
                              {(item.retryCount ?? 0) < 3 ? (
                                <RetryButton
                                  isRetrying={retryingId === item.id}
                                  onClick={async () => {
                                    setRetryingId(item.id);
                                    try {
                                      const updated = await apiClient.retryApprovalExecution(item.id);
                                      if (updated.status === 'approved') {
                                        toast.success('Action retried successfully');
                                      }
                                      setHistory((prev) => prev.map((a) =>
                                        a.id === item.id ? { ...a, ...updated } : a
                                      ));
                                    } catch (err) {
                                      if (err instanceof ApiError && err.status === 409) {
                                        setHistory((prev) => prev.map((a) =>
                                          a.id === item.id ? { ...a, status: 'retrying' } : a
                                        ));
                                      } else {
                                        showErrorToast(err);
                                      }
                                      try {
                                        const refreshed = await apiClient.getApproval(item.id);
                                        setHistory((prev) => prev.map((a) =>
                                          a.id === item.id ? { ...a, ...refreshed } : a
                                        ));
                                      } catch { /* intentional: best-effort refresh */ }
                                    } finally {
                                      setRetryingId(null);
                                    }
                                  }}
                                />
                              ) : (
                                <span className="text-2xs text-content-tertiary">Max retries reached</span>
                              )}
                              <span className="text-2xs text-content-tertiary">
                                {(item.retryCount ?? 0)}/3
                              </span>
                            </div>
                          )}
                          <span className="text-2xs text-content-tertiary">
                            {(item.resolvedAt || item.createdAt)
                              ? new Date(item.resolvedAt ?? item.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
                              : ''}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}

                  {historyLoading && historyPage > 1 && (
                    <div className="space-y-2">
                      {[1, 2, 3].map(i => (
                        <div key={i} className="rounded-xl border border-edge p-4 bg-surface-secondary/30 animate-pulse">
                          <div className="h-4 w-40 bg-surface-tertiary rounded mb-2" />
                          <div className="h-3 w-28 bg-surface-tertiary rounded" />
                        </div>
                      ))}
                    </div>
                  )}
                  {hasMoreHistory && !historyLoading && (
                    <div className="flex justify-center pt-2">
                      <Button variant="ghost" size="sm" onClick={() => setHistoryPage((p) => p + 1)}>
                        Load more
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </Tabs>

        <AnimatePresence>
          {isBatchSelecting && (
            <motion.div
              initial={{ y: 20, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 20, opacity: 0 }}
              transition={{ type: 'spring', damping: 25, stiffness: 400 }}
              aria-live="assertive"
              className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 rounded-xl border border-edge bg-surface-secondary px-5 py-3 shadow-lg"
            >
              <span className="text-sm text-content-secondary">{selectedApprovalIds.size} selected</span>
              <Button size="sm" onClick={handleBatchApprove} disabled={batchProcessing} loading={batchProcessing}>
                {batchProcessing ? 'Approving...' : 'Approve all'}
              </Button>
              <Button variant="danger" size="sm" disabled={batchProcessing} onClick={() => {
                const targets = approvals.filter((a) => selectedApprovalIds.has(a.id));
                setBatchDenyTarget(targets);
              }}>
                Deny all
              </Button>
              <button
                type="button"
                onClick={() => setSelectedApprovalIds(new Set())}
                className="ml-1 text-content-tertiary hover:text-content-secondary transition-colors"
                aria-label="Clear selection"
              >
                <X className="h-4 w-4" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {batchDenyTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
            onClick={() => setBatchDenyTarget(null)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
              className="w-full max-w-md rounded-xl border border-edge bg-surface-secondary p-6"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-sm font-semibold text-content-primary mb-2">
                Deny {batchDenyTarget.length} approval{batchDenyTarget.length !== 1 ? 's' : ''}?
              </h3>
              <p className="text-xs text-content-tertiary mb-3">
                The affected rules will not execute until re-requested:
              </p>
              <ul className="text-xs text-content-secondary space-y-1 mb-6 max-h-40 overflow-y-auto">
                {batchDenyTarget.map((a) => (
                  <li key={a.id} className="flex items-center gap-2">
                    <span className="h-1 w-1 rounded-full bg-danger shrink-0" />
                    {a.ruleSnapshot?.name ?? 'Unknown rule'}
                  </li>
                ))}
              </ul>
              <div className="flex items-center justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={() => setBatchDenyTarget(null)}>Cancel</Button>
                <Button variant="danger" size="sm" onClick={handleBatchDeny}>
                  <Trash2 className="h-3.5 w-3.5" /> Deny all
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}

        {confirmUnverifiedApproval && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
            onClick={() => setConfirmUnverifiedApproval(null)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
              className="w-full max-w-md rounded-xl border border-warning/30 bg-surface-secondary p-6"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start gap-3 mb-4">
                <AlertTriangle className="h-5 w-5 text-warning shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-sm font-semibold text-content-primary">
                    Requester identity not verified
                  </h3>
                  <p className="text-xs text-content-tertiary mt-1">
                    The team directory could not be loaded. Are you sure you want to approve this request without verifying who submitted it?
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={() => setConfirmUnverifiedApproval(null)}>Cancel</Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setConfirmUnverifiedApproval(null);
                    const idx = approvals.findIndex(a => a.id === confirmUnverifiedApproval);
                    if (idx >= 0) {
                      setActiveIndex(idx);
                      actionInFlightRef.current = false;
                      setTimeout(() => {
                        const approval = approvals[idx];
                        if (!approval) return;
                        actionInFlightRef.current = true;
                        clearDenyState();
                        const removed = approval;
                        const filtered = approvals.filter(a => a.id !== removed.id);
                        setData({ data: filtered, page: 1, pageSize: 20 });
                        setActiveIndex(prev => Math.min(prev, Math.max(0, filtered.length - 1)));
                        skipNextPollRef.current = true;
                        apiClient.approveRequest(removed.id)
                          .then((result) => {
                            if (result.status === 'approved_execution_failed') {
                              toast.warning('Approved, but the action failed to execute.');
                            } else {
                              toast.success(`"${removed.ruleSnapshot?.name || 'Request'}" approved`);
                            }
                          })
                          .catch((e) => {
                            setData(prev => {
                              if (!prev) return prev;
                              const copy = [...prev.data];
                              copy.splice(idx, 0, removed);
                              return { ...prev, data: copy };
                            });
                            setActiveIndex(idx);
                            showErrorToast(e);
                          })
                          .finally(() => { actionInFlightRef.current = false; });
                      }, 0);
                    }
                  }}
                >
                  Approve anyway
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}

        <ShortcutHelp open={isHelpOpen} onClose={() => setIsHelpOpen(false)} />

        <div aria-live="polite" aria-atomic="true" className="sr-only">
          {announcement}
        </div>
      </div>
    </PageTransition>
  );
}
