'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { Check, AlertTriangle } from 'lucide-react';
import Link from 'next/link';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { toast } from 'sonner';
import { PageTransition } from '@/components/ui/motion';
import { Button } from '@/components/ui/button';
import { ApprovalCard } from '@/components/approvals/approval-card';
import { ShortcutBar } from '@/components/approvals/shortcut-bar';
import { ShortcutHelp } from '@/components/approvals/shortcut-help';
import { usePoll } from '@/hooks/use-poll';
import { StaleDataBanner } from '@/components/ui/stale-indicator';
import { usePermissions } from '@/hooks/use-permissions';
import { useApprovalShortcuts } from '@/hooks/use-approval-shortcuts';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import type { ApprovalSummary, TeamMember } from '@tinyops/shared';

type PollData = { data: ApprovalSummary[]; page: number; pageSize: number };

export default function ApprovalsPage() {
  const prefersReducedMotion = useReducedMotion();
  const permissions = usePermissions();
  const canApprove = permissions.canApprove ?? false;

  const [activeIndex, setActiveIndex] = useState(0);
  const [hasInteracted, setHasInteracted] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [confirmingDenyId, setConfirmingDenyId] = useState<string | null>(null);
  const [denyCountdown, setDenyCountdown] = useState(0);
  const [announcement, setAnnouncement] = useState('');
  const [rolledBackIds, setRolledBackIds] = useState<Set<string>>(new Set());
  const [lastInputMethod, setLastInputMethod] = useState<'keyboard' | 'mouse'>('keyboard');
  const [members, setMembers] = useState<Map<string, string>>(new Map());

  const actionInFlightRef = useRef(false);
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
  const approvals = data?.data ?? [];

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
      .then((m: TeamMember[]) => {
        const map = new Map<string, string>();
        m.forEach((member) => map.set(member.userId, member.name ?? member.email));
        setMembers(map);
      })
      .catch((e) => { console.error(e); });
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
    if (localStorage.getItem(key)) return;
    const timer = setTimeout(() => {
      toast('Pro tip: Use keyboard shortcuts to process approvals faster. Press ? for help.', { duration: 6000 });
      localStorage.setItem(key, '1');
    }, 1500);
    return () => clearTimeout(timer);
  }, [hasData]);

  useEffect(() => {
    const handler = () => setLastInputMethod('mouse');
    window.addEventListener('pointerdown', handler);
    return () => window.removeEventListener('pointerdown', handler);
  }, []);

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
      await apiClient.approveRequest(removed.id);
      toast.success(`"${removed.ruleSnapshot?.name || 'Request'}" approved`);
    } catch (e) {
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
  }, [approvals, activeIndex, setData, clearDenyState]);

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
  }, [approvals, setData]);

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

  useApprovalShortcuts({
    enabled: canApprove && !isHelpOpen,
    onApprove: guardedApprove,
    onDeny: guardedDeny,
    onNext: handleNext,
    onPrevious: handlePrevious,
    onHelp: handleHelp,
    onEscape: handleEscape,
  });

  const exitAnimation = prefersReducedMotion
    ? { opacity: 0 }
    : { opacity: 0, y: -4 };

  const confirmText = lastInputMethod === 'keyboard' ? 'Press D to confirm' : 'Click again to confirm';

  return (
    <PageTransition>
      <div className="max-w-2xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-lg font-semibold text-content-primary tracking-tight">
              Pending Approvals
              {approvals.length > 0 && (
                <span className="ml-2 text-sm font-normal text-content-tertiary">({approvals.length})</span>
              )}
            </h2>
            <p className="text-xs text-content-tertiary mt-0.5">Review and process approval requests</p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleHelp}
            className="hidden sm:flex"
          >
            ? Shortcuts
          </Button>
        </div>

        <StaleDataBanner visible={isStale} onRetry={refresh} context="Pending approvals" lastSuccessAt={lastSuccessAt} />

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
            <p className="text-xs text-content-tertiary mt-1">No pending approvals</p>
            <Link href="/rules" className="text-xs text-accent hover:text-accent-muted transition-colors mt-3">
              View all rules
            </Link>
          </div>
        )}

        {approvals.length > 0 && (
          <>
            <ul
              ref={listRef}
              tabIndex={0}
              aria-label="Pending approvals"
              className="space-y-3 outline-none focus-visible:ring-2 focus-visible:ring-accent/50 rounded-xl"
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
                        onApprove={handleApprove}
                        onDeny={handleDeny}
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

        <ShortcutHelp open={isHelpOpen} onClose={() => setIsHelpOpen(false)} />

        <div aria-live="polite" aria-atomic="true" className="sr-only">
          {announcement}
        </div>
      </div>
    </PageTransition>
  );
}
