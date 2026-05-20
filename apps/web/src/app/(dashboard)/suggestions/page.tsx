'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { AlertTriangle, CheckCircle, Clock, Lightbulb, RotateCw, Search } from 'lucide-react';
import { NativeSelect } from '@/components/ui/native-select';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { usePoll } from '@/hooks/use-poll';
import { apiClient, ApiError } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { safeLocalStorage } from '@/lib/safe-storage';
import { cn } from '@/lib/utils';
import { FullSuggestionCard } from '@/components/suggestions/full-suggestion-card';
import { getSourceConfig } from '@/components/suggestions/source-config';
import { CustomizeRuleSheet } from '@/components/suggestions/customize-rule-sheet';
import { PageTransition } from '@/components/ui/motion';
import type { AISuggestion, SuggestionListResponse, SuggestionSource } from '@tinyops/shared';

type SortOption = 'priority' | 'confidence' | 'newest';
type ActionType = 'accepting' | 'dismissing' | 'snoozing';

const ACCEPTED_IDS_KEY = 'suggestions_accepted_ids';
const ACCEPTED_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface StoredAcceptedId {
  id: string;
  at: number;
}

function getStoredAcceptedIds(): Set<string> {
  try {
    const raw = safeLocalStorage.getItem(ACCEPTED_IDS_KEY);
    if (!raw) return new Set();
    const entries = JSON.parse(raw) as StoredAcceptedId[];
    const now = Date.now();
    const valid = entries.filter(e => now - e.at < ACCEPTED_TTL_MS);
    if (valid.length !== entries.length) {
      safeLocalStorage.setItem(ACCEPTED_IDS_KEY, JSON.stringify(valid));
    }
    return new Set(valid.map(e => e.id));
  } catch {
    return new Set();
  }
}

function addStoredAcceptedId(id: string): void {
  try {
    const raw = safeLocalStorage.getItem(ACCEPTED_IDS_KEY);
    const entries = raw ? (JSON.parse(raw) as StoredAcceptedId[]) : [];
    entries.push({ id, at: Date.now() });
    const now = Date.now();
    const valid = entries.filter(e => now - e.at < ACCEPTED_TTL_MS).slice(-50);
    safeLocalStorage.setItem(ACCEPTED_IDS_KEY, JSON.stringify(valid));
  } catch {
    // localStorage unavailable
  }
}

export default function SuggestionsPage() {
  const router = useRouter();
  const [sourceFilter, setSourceFilter] = useState<SuggestionSource | undefined>();
  const [sort, setSort] = useState<SortOption>('priority');
  const [page, setPage] = useState(1);
  const scrollTargetRef = useRef<string | null>(null);

  // Per-item loading state
  const actionsInProgressRef = useRef<Map<string, ActionType>>(new Map());
  const [actionsInProgress, setActionsInProgress] = useState<Map<string, ActionType>>(new Map());

  // Recently-removed IDs — filters poll results during undo window
  const recentlyRemovedRef = useRef<Map<string, number>>(new Map());
  const REMOVAL_GRACE_PERIOD = 8000;

  // Visual rollback flash
  const [rolledBackIds, setRolledBackIds] = useState<Set<string>>(new Set());

  // Exit action tracking for distinct animations
  const exitActionsRef = useRef<Map<string, 'accepted' | 'dismissed' | 'snoozed' | 'gone'>>(new Map());

  // Timer tracking for cleanup
  const pendingTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  // Focus management
  const lastRemovedIndexRef = useRef<number>(-1);

  // Session stats tracking
  const sessionStatsRef = useRef({ created: 0, dismissed: 0, snoozed: 0, gone: 0 });
  const summaryDismissedRef = useRef(false);
  const [showSessionSummary, setShowSessionSummary] = useState(false);
  const [sessionStats, setSessionStats] = useState({ created: 0, dismissed: 0, snoozed: 0 });
  const summaryTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const prefersReducedMotion = useReducedMotion();

  // Budget state: undefined=loading, null=free plan, object=budget data
  const [budget, setBudget] = useState<{ used: number; limit: number; remaining: number; resetAt: string } | null | undefined>(undefined);

  useEffect(() => {
    apiClient.getSuggestionsBudget()
      .then((data) => {
        if (data && 'used' in data) {
          setBudget(data as { used: number; limit: number; remaining: number; resetAt: string });
        } else {
          setBudget(null);
        }
      })
      .catch(() => setBudget(null));
  }, []);

  const trackTimer = (id: ReturnType<typeof setTimeout>) => {
    pendingTimersRef.current.add(id);
    return id;
  };

  const startAction = (id: string, action: ActionType) => {
    actionsInProgressRef.current.set(id, action);
    setActionsInProgress(new Map(actionsInProgressRef.current));
  };

  const endAction = (id: string) => {
    actionsInProgressRef.current.delete(id);
    setActionsInProgress(new Map(actionsInProgressRef.current));
  };

  const flashRollback = (id: string) => {
    setRolledBackIds(prev => new Set(prev).add(id));
    const timerId = trackTimer(setTimeout(() => {
      setRolledBackIds(prev => { const next = new Set(prev); next.delete(id); return next; });
      pendingTimersRef.current.delete(timerId);
    }, 2000));
  };

  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if (hash) scrollTargetRef.current = hash;
    safeLocalStorage.setItem('suggestions_last_visited', Date.now().toString());
  }, []);

  // Timer cleanup on unmount
  useEffect(() => {
    return () => {
      for (const id of pendingTimersRef.current) clearTimeout(id);
      pendingTimersRef.current.clear();
    };
  }, []);

  // Periodically clean up expired entries from recentlyRemovedRef
  useEffect(() => {
    const interval = setInterval(() => {
      const now = Date.now();
      let changed = false;
      for (const [id, ts] of recentlyRemovedRef.current) {
        if (now - ts > REMOVAL_GRACE_PERIOD) {
          recentlyRemovedRef.current.delete(id);
          changed = true;
        }
      }
    }, REMOVAL_GRACE_PERIOD);
    return () => clearInterval(interval);
  }, []);

  const fetchSuggestions = useCallback(async (): Promise<SuggestionListResponse> => {
    const result = await apiClient.getSuggestions({ page, pageSize: 20, source: sourceFilter, sort });

    // Filter out recently-removed items and localStorage-accepted items
    const storedAccepted = getStoredAcceptedIds();
    if (recentlyRemovedRef.current.size > 0 || storedAccepted.size > 0) {
      const filtered = result.data.filter(
        (s: AISuggestion) => !recentlyRemovedRef.current.has(s.id) && !storedAccepted.has(s.id)
      );
      return {
        ...result,
        data: filtered,
        activeCount: result.activeCount - (result.data.length - filtered.length),
      };
    }

    return result;
  }, [page, sourceFilter, sort]);

  const { data, setData, loading, error, refresh, isStale, isFetching } = usePoll(fetchSuggestions, 60_000);

  useEffect(() => {
    if (scrollTargetRef.current && data?.data.length) {
      const el = document.getElementById(scrollTargetRef.current);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        scrollTargetRef.current = null;
      }
    }
  }, [data]);

  // Focus management: move focus to next card after removal
  useEffect(() => {
    if (lastRemovedIndexRef.current >= 0 && data?.data.length) {
      const nextIndex = Math.min(lastRemovedIndexRef.current, data.data.length - 1);
      const nextCard = document.getElementById(data.data[nextIndex]?.id);
      nextCard?.focus();
      lastRemovedIndexRef.current = -1;
    }
  }, [data]);

  // Auto-decrement page when last item on page > 1 is removed
  useEffect(() => {
    if (data && data.data.length === 0 && page > 1) {
      setPage(p => p - 1);
    }
  }, [data, page]);

  // Session summary visibility
  useEffect(() => {
    const stats = sessionStatsRef.current;
    const sessionTotal = stats.created + stats.dismissed + stats.snoozed + stats.gone;
    const listEmpty = data !== null && data.data.length === 0 && !data.hasMore;

    if (listEmpty && sessionTotal >= 2 && !summaryDismissedRef.current && !showSessionSummary) {
      setSessionStats({ created: stats.created, dismissed: stats.dismissed, snoozed: stats.snoozed });
      setShowSessionSummary(true);
      if (summaryTimerRef.current) clearTimeout(summaryTimerRef.current);
      summaryTimerRef.current = setTimeout(() => {
        summaryDismissedRef.current = true;
        setShowSessionSummary(false);
      }, 8000);
    } else if (!listEmpty && showSessionSummary) {
      setShowSessionSummary(false);
      summaryDismissedRef.current = false;
      if (summaryTimerRef.current) clearTimeout(summaryTimerRef.current);
    }
  }, [data, showSessionSummary]);

  useEffect(() => {
    return () => {
      if (summaryTimerRef.current) clearTimeout(summaryTimerRef.current);
    };
  }, []);

  const ACCEPT_TIMEOUT_MS = 15_000;

  // handleAccept — PESSIMISTIC
  const handleAccept = useCallback(async (id: string) => {
    if (actionsInProgressRef.current.has(id)) return;
    startAction(id, 'accepting');

    const timeoutId = trackTimer(setTimeout(() => {
      endAction(id);
      showErrorToast(new Error('Request timed out'), { onRetry: () => handleAccept(id) });
      pendingTimersRef.current.delete(timeoutId);
    }, ACCEPT_TIMEOUT_MS));

    try {
      const result = await apiClient.acceptSuggestion(id);
      clearTimeout(timeoutId);
      pendingTimersRef.current.delete(timeoutId);
      if (!actionsInProgressRef.current.has(id)) return;
      exitActionsRef.current.set(id, 'accepted');
      setData(prev => {
        if (!prev) return null;
        const idx = prev.data.findIndex((s: AISuggestion) => s.id === id);
        if (idx >= 0) lastRemovedIndexRef.current = idx;
        return {
          ...prev,
          data: prev.data.filter((s: AISuggestion) => s.id !== id),
          activeCount: prev.activeCount - 1,
          total: prev.total - 1,
        };
      });
      recentlyRemovedRef.current.set(id, Date.now());
      addStoredAcceptedId(id);
      if (result.alreadyAccepted) {
        toast('A teammate already accepted this suggestion', {
          action: { label: 'View rule', onClick: () => router.push(`/rules/${result.ruleId}`) },
        });
      } else {
        sessionStatsRef.current.created++;
        toast.success(`Rule "${result.ruleName ?? 'Rule'}" created in observe mode`, {
          description: 'Watches for matching events without blocking anything.',
          action: { label: 'View', onClick: () => router.push(`/rules/${result.ruleId}`) },
        });
      }
    } catch (error) {
      clearTimeout(timeoutId);
      pendingTimersRef.current.delete(timeoutId);
      if (!actionsInProgressRef.current.has(id)) return;
      if (error instanceof ApiError && error.status === 404) {
        exitActionsRef.current.set(id, 'gone');
        setData(prev => {
          if (!prev) return null;
          const idx = prev.data.findIndex((s: AISuggestion) => s.id === id);
          if (idx >= 0) lastRemovedIndexRef.current = idx;
          return {
            ...prev,
            data: prev.data.filter((s: AISuggestion) => s.id !== id),
            activeCount: prev.activeCount - 1,
            total: prev.total - 1,
          };
        });
        recentlyRemovedRef.current.set(id, Date.now());
        sessionStatsRef.current.gone++;
        toast('This suggestion is no longer available');
      } else if (error instanceof ApiError && error.status === 409) {
        exitActionsRef.current.set(id, 'gone');
        setData(prev => {
          if (!prev) return null;
          const idx = prev.data.findIndex((s: AISuggestion) => s.id === id);
          if (idx >= 0) lastRemovedIndexRef.current = idx;
          return {
            ...prev,
            data: prev.data.filter((s: AISuggestion) => s.id !== id),
            activeCount: prev.activeCount - 1,
            total: prev.total - 1,
          };
        });
        recentlyRemovedRef.current.set(id, Date.now());
        sessionStatsRef.current.gone++;
        toast('This suggestion was already handled');
      } else if (error instanceof ApiError && error.status === 402) {
        toast.error('Rule limit reached', {
          description: 'Upgrade your plan to create more rules.',
          action: {
            label: 'Upgrade',
            onClick: () => router.push('/settings/billing?action=upgrade&returnPath=/suggestions'),
          },
        });
      } else {
        showErrorToast(error, { onRetry: () => handleAccept(id) });
      }
    } finally {
      endAction(id);
    }
  }, [setData, router]);

  // handleDismiss — OPTIMISTIC with splice-at-index rollback
  const handleDismiss = useCallback(async (id: string, reason?: string) => {
    if (actionsInProgressRef.current.has(id)) return;
    startAction(id, 'dismissing');
    recentlyRemovedRef.current.set(id, Date.now());
    exitActionsRef.current.set(id, 'dismissed');

    let removedItem: AISuggestion | undefined;
    let removedIndex = -1;

    setData(prev => {
      if (!prev) return null;
      removedIndex = prev.data.findIndex((s: AISuggestion) => s.id === id);
      removedItem = prev.data[removedIndex];
      if (removedIndex >= 0) lastRemovedIndexRef.current = removedIndex;
      return {
        ...prev,
        data: prev.data.filter((s: AISuggestion) => s.id !== id),
        activeCount: prev.activeCount - 1,
        total: prev.total - 1,
      };
    });
    sessionStatsRef.current.dismissed++;

    try {
      await apiClient.dismissSuggestion(id, reason);
      toast('Dismissed', {
        action: {
          label: 'Undo',
          onClick: () => {
            sessionStatsRef.current.dismissed--;
            if (removedItem) {
              setData(prev => {
                if (!prev) return prev;
                const copy = [...prev.data];
                copy.splice(Math.min(removedIndex, copy.length), 0, removedItem!);
                return { ...prev, data: copy, activeCount: prev.activeCount + 1, total: prev.total + 1 };
              });
              recentlyRemovedRef.current.delete(id);
            }
            apiClient.restoreSuggestion(id).catch(e => {
              sessionStatsRef.current.dismissed++;
              recentlyRemovedRef.current.set(id, Date.now());
              setData(prev => prev ? {
                ...prev,
                data: prev.data.filter((s: AISuggestion) => s.id !== id),
                activeCount: prev.activeCount - 1,
                total: prev.total - 1,
              } : null);
              showErrorToast(e);
            });
          },
        },
        duration: 7000,
      });
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.status === 409)) {
        toast(error.status === 404 ? 'This suggestion is no longer available' : 'This suggestion was already handled');
      } else {
        sessionStatsRef.current.dismissed--;
        recentlyRemovedRef.current.delete(id);
        if (removedItem) {
          setData(prev => {
            if (!prev) return prev;
            const copy = [...prev.data];
            copy.splice(Math.min(removedIndex, copy.length), 0, removedItem!);
            return { ...prev, data: copy, activeCount: prev.activeCount + 1, total: prev.total + 1 };
          });
          flashRollback(id);
        }
        showErrorToast(error, { onRetry: () => handleDismiss(id, reason) });
      }
    } finally {
      endAction(id);
    }
  }, [setData]);

  // handleSnooze — OPTIMISTIC with splice-at-index rollback + undo
  const handleSnooze = useCallback(async (id: string, days: 7 | 14 | 30) => {
    if (actionsInProgressRef.current.has(id)) return;
    startAction(id, 'snoozing');
    recentlyRemovedRef.current.set(id, Date.now());
    exitActionsRef.current.set(id, 'snoozed');

    let removedItem: AISuggestion | undefined;
    let removedIndex = -1;

    setData(prev => {
      if (!prev) return null;
      removedIndex = prev.data.findIndex((s: AISuggestion) => s.id === id);
      removedItem = prev.data[removedIndex];
      if (removedIndex >= 0) lastRemovedIndexRef.current = removedIndex;
      return {
        ...prev,
        data: prev.data.filter((s: AISuggestion) => s.id !== id),
        activeCount: prev.activeCount - 1,
        total: prev.total - 1,
      };
    });
    sessionStatsRef.current.snoozed++;

    try {
      await apiClient.snoozeSuggestion(id, days);
      const resumeDate = new Date();
      resumeDate.setDate(resumeDate.getDate() + days);
      toast(`Snoozed for ${days} days`, {
        description: `Will resurface ${resumeDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`,
        action: {
          label: 'Undo',
          onClick: () => {
            sessionStatsRef.current.snoozed--;
            if (removedItem) {
              setData(prev => {
                if (!prev) return prev;
                const copy = [...prev.data];
                copy.splice(Math.min(removedIndex, copy.length), 0, removedItem!);
                return { ...prev, data: copy, activeCount: prev.activeCount + 1, total: prev.total + 1 };
              });
              recentlyRemovedRef.current.delete(id);
            }
            apiClient.restoreSuggestion(id).catch(e => {
              sessionStatsRef.current.snoozed++;
              recentlyRemovedRef.current.set(id, Date.now());
              setData(prev => prev ? {
                ...prev,
                data: prev.data.filter((s: AISuggestion) => s.id !== id),
                activeCount: prev.activeCount - 1,
                total: prev.total - 1,
              } : null);
              showErrorToast(e);
            });
          },
        },
        duration: 7000,
      });
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.status === 409)) {
        toast(error.status === 404 ? 'This suggestion is no longer available' : 'This suggestion was already handled');
      } else {
        sessionStatsRef.current.snoozed--;
        recentlyRemovedRef.current.delete(id);
        if (removedItem) {
          setData(prev => {
            if (!prev) return prev;
            const copy = [...prev.data];
            copy.splice(Math.min(removedIndex, copy.length), 0, removedItem!);
            return { ...prev, data: copy, activeCount: prev.activeCount + 1, total: prev.total + 1 };
          });
          flashRollback(id);
        }
        showErrorToast(error, { onRetry: () => handleSnooze(id, days) });
      }
    } finally {
      endAction(id);
    }
  }, [setData]);

  const [scanning, setScanning] = useState(false);

  const handleScan = useCallback(async () => {
    if (scanning) return;
    setScanning(true);
    try {
      const result = await apiClient.scanSuggestions();
      if (result.count > 0) {
        toast.success(`Found ${result.count} suggestion${result.count > 1 ? 's' : ''}`);
        await refresh();
      } else {
        toast('No new issues detected');
      }
    } catch (error) {
      showErrorToast(error);
    } finally {
      setScanning(false);
    }
  }, [scanning, refresh]);

  const [customizeSuggestion, setCustomizeSuggestion] = useState<AISuggestion | null>(null);

  const handleCustomize = useCallback((suggestion: AISuggestion) => {
    setCustomizeSuggestion(suggestion);
  }, []);

  const handleCustomizeAccepted = useCallback((result: { ruleId: string; ruleName: string; alreadyAccepted?: boolean }) => {
    if (customizeSuggestion) {
      const removedId = customizeSuggestion.id;
      exitActionsRef.current.set(removedId, 'accepted');
      setData(prev => prev ? {
        ...prev,
        data: prev.data.filter((s: AISuggestion) => s.id !== removedId),
        activeCount: prev.activeCount - 1,
        total: prev.total - 1,
      } : null);
      recentlyRemovedRef.current.set(removedId, Date.now());
      addStoredAcceptedId(removedId);

      if (result.alreadyAccepted) {
        toast('This suggestion was already accepted', {
          action: { label: 'View rule', onClick: () => router.push(`/rules/${result.ruleId}`) },
        });
      } else {
        sessionStatsRef.current.created++;
        toast.success(`Rule "${result.ruleName}" created in observe mode`, {
          description: 'Watches for matching events without blocking anything.',
          action: { label: 'View', onClick: () => router.push(`/rules/${result.ruleId}`) },
        });
      }
    }
    setCustomizeSuggestion(null);
  }, [customizeSuggestion, setData, router]);

  const sourceFilters: Array<{ key: SuggestionSource | undefined; label: string }> = [
    { key: undefined, label: 'All' },
    { key: 'github', label: 'GitHub' },
    { key: 'vercel', label: 'Vercel' },
    { key: 'supabase', label: 'Supabase' },
  ];

  const sortOptions: { value: SortOption; label: string }[] = [
    { value: 'priority', label: 'Priority' },
    { value: 'confidence', label: 'Confidence' },
    { value: 'newest', label: 'Newest' },
  ];

  return (
    <PageTransition>
      <div className="mx-auto max-w-4xl px-4 py-6">
        <div className="mb-6">
          <div className="flex items-center gap-2 mb-1">
            <Lightbulb className="h-5 w-5 text-accent" />
            <h1 className="text-lg font-semibold text-content-primary">Suggestions</h1>
          </div>
          <p className="text-sm text-content-secondary">
            Issues and opportunities detected in your integrations
          </p>
          {budget && budget.remaining === 0 && data && data.data.length > 0 && (
            <div
              role="status"
              className="mt-3 flex items-center gap-2 rounded-lg border border-warning/20 bg-warning/5 px-4 py-2.5 text-sm text-content-secondary"
            >
              <Clock className="h-3.5 w-3.5 text-warning shrink-0" />
              <span>
                Monthly scan limit reached. New AI scans available {new Date(budget.resetAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}.
              </span>
              <button
                onClick={() => router.push('/settings/billing?action=upgrade')}
                className="ml-auto text-xs font-medium text-accent hover:underline whitespace-nowrap"
              >
                Need more?
              </button>
            </div>
          )}
          <span role="status" className="sr-only" aria-live="polite" aria-atomic="true">
            {budget && budget.remaining === 0
              ? `Monthly scan limit reached. New scans available ${new Date(budget.resetAt).toLocaleDateString()}.`
              : ''}
          </span>
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {sourceFilters.map(({ key, label }) => {
              const config = key ? getSourceConfig(key) : null;
              const isActive = sourceFilter === key;
              const FilterIcon = config?.icon;
              return (
                <button
                  key={label}
                  onClick={() => { setSourceFilter(key); setPage(1); }}
                  className={cn(
                    'flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-all min-h-[44px]',
                    isActive
                      ? config
                        ? cn(config.tint, config.iconColor, 'border', config.activeBorderClass)
                        : 'bg-accent/10 text-accent border border-accent/20'
                      : 'text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary border border-transparent',
                  )}
                >
                  {FilterIcon && <FilterIcon className="h-3.5 w-3.5" aria-hidden="true" />}
                  {label}
                </button>
              );
            })}
          </div>
          <NativeSelect
            value={sort}
            onChange={(e) => setSort(e.target.value as SortOption)}
            size="sm"
            className="ml-auto"
          >
            {sortOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </NativeSelect>
        </div>

        {!!error && !data && (
          <div className="rounded-xl border border-edge bg-surface-secondary/50 p-8 text-center">
            <div className="h-8 w-8 rounded-xl bg-status-warning-subtle flex items-center justify-center mx-auto mb-3">
              <AlertTriangle className="h-4 w-4 text-status-warning" aria-hidden="true" />
            </div>
            <p className="text-sm font-medium text-content-primary mb-1">
              Suggestions temporarily unavailable
            </p>
            <p className="text-xs text-content-secondary mb-4">
              We are having trouble loading your suggestions. Your rules continue working normally.
            </p>
            <button onClick={refresh} className="text-xs font-medium text-accent hover:underline">
              Try again
            </button>
          </div>
        )}

        {loading && !data && (
          <div className="flex items-center justify-center py-16">
            <RotateCw className="h-5 w-5 animate-spin text-content-tertiary" />
          </div>
        )}

        {data && data.data.length === 0 && !data.hasMore && !sourceFilter && (
          <div aria-live="polite" aria-atomic="true">
          <AnimatePresence mode="wait">
            {showSessionSummary ? (
              <motion.div
                key="session-summary"
                role="status"
                initial={prefersReducedMotion ? false : { opacity: 0, y: 8, filter: 'blur(8px)' }}
                animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4, filter: 'blur(4px)' }}
                transition={{ duration: prefersReducedMotion ? 0 : 0.4, ease: [0.25, 0.46, 0.45, 0.94] }}
                className="rounded-xl border border-success/20 bg-success/5 p-8 text-center"
              >
                <motion.div
                  initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: prefersReducedMotion ? 0 : 0.3, delay: 0.1 }}
                >
                  <CheckCircle className="h-8 w-8 text-success mx-auto mb-3" />
                </motion.div>
                <p className="text-sm font-semibold text-content-primary mb-4">All caught up</p>
                <motion.div
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: prefersReducedMotion ? 0 : 0.25, delay: 0.15 }}
                  className="flex items-center justify-center gap-6 mb-4"
                >
                  {sessionStats.created > 0 && (
                    <div className="flex flex-col items-center">
                      <span className="text-2xl font-semibold text-content-primary">{sessionStats.created}</span>
                      <span className="text-xs text-content-secondary">rules created</span>
                    </div>
                  )}
                  {sessionStats.snoozed > 0 && (
                    <div className="flex flex-col items-center">
                      <span className="text-2xl font-semibold text-content-primary">{sessionStats.snoozed}</span>
                      <span className="text-xs text-content-secondary">snoozed (will return)</span>
                    </div>
                  )}
                  {sessionStats.dismissed > 0 && (
                    <div className="flex flex-col items-center">
                      <span className="text-2xl font-semibold text-content-primary">{sessionStats.dismissed}</span>
                      <span className="text-xs text-content-secondary">dismissed</span>
                    </div>
                  )}
                </motion.div>
                <span className="sr-only">
                  All caught up.{' '}
                  {[
                    sessionStats.created > 0 && `${sessionStats.created} rules created`,
                    sessionStats.snoozed > 0 && `${sessionStats.snoozed} snoozed`,
                    sessionStats.dismissed > 0 && `${sessionStats.dismissed} dismissed`,
                  ].filter(Boolean).join(', ')}{' '}
                  this session.
                </span>
                <div className="flex items-center justify-center gap-4 mt-1">
                  {sessionStats.created > 0 && (
                    <Link
                      href="/rules"
                      className="rounded-lg px-3 py-1.5 text-xs font-medium text-accent hover:bg-accent/10 transition-colors"
                    >
                      View rules &rarr;
                    </Link>
                  )}
                  <button
                    onClick={() => {
                      summaryDismissedRef.current = true;
                      setShowSessionSummary(false);
                      if (summaryTimerRef.current) clearTimeout(summaryTimerRef.current);
                    }}
                    className="rounded-lg px-3 py-1.5 text-xs font-medium text-content-tertiary hover:text-content-secondary transition-colors"
                  >
                    Dismiss
                  </button>
                </div>
              </motion.div>
            ) : budget && budget.remaining === 0 ? (
              <motion.div
                key="budget-exhausted"
                initial={prefersReducedMotion ? false : { opacity: 0, y: 8, filter: 'blur(8px)' }}
                animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4, filter: 'blur(4px)' }}
                transition={{ duration: prefersReducedMotion ? 0 : 0.4, ease: [0.25, 0.46, 0.45, 0.94] }}
                className="rounded-xl border border-edge bg-surface-secondary/50 p-8 text-center"
              >
                <Clock className="h-8 w-8 text-content-tertiary mx-auto mb-3" />
                <p className="text-sm font-medium text-content-primary mb-1">All suggestions reviewed</p>
                <p className="text-xs text-content-secondary mb-4">
                  New AI scans available {new Date(budget.resetAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}.
                  Your existing rules continue working.
                </p>
                <button
                  onClick={() => router.push('/settings/billing?action=upgrade')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-edge px-3 py-1.5 text-xs font-medium text-content-primary hover:bg-surface-secondary transition-colors"
                >
                  Upgrade for more scans
                </button>
              </motion.div>
            ) : (
              <motion.div
                key="healthy-state"
                initial={prefersReducedMotion ? false : { opacity: 0, y: 8, filter: 'blur(8px)' }}
                animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
                transition={{ duration: prefersReducedMotion ? 0 : 0.4, ease: [0.25, 0.46, 0.45, 0.94] }}
                className="rounded-xl border border-edge bg-surface-secondary/50 p-8 text-center"
              >
                <Lightbulb className="h-8 w-8 text-content-tertiary mx-auto mb-3" />
                <p className="text-sm font-medium text-content-primary mb-1">Your setup looks healthy</p>
                <p className="text-xs text-content-secondary mb-4">
                  We check periodically and will notify you if we spot something.
                </p>
                <button
                  onClick={handleScan}
                  disabled={scanning || budget === undefined}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-edge px-3 py-1.5 text-xs font-medium text-content-primary hover:bg-surface-secondary transition-colors disabled:opacity-50"
                >
                  {scanning ? (
                    <RotateCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Search className="h-3.5 w-3.5" />
                  )}
                  {scanning ? 'Scanning...' : 'Scan now'}
                </button>
                {budget && budget.remaining <= 2 && budget.remaining > 0 && (
                  <p className="mt-2 text-2xs text-content-tertiary">
                    {budget.remaining} scan{budget.remaining > 1 ? 's' : ''} remaining this month
                  </p>
                )}
              </motion.div>
            )}
          </AnimatePresence>
          </div>
        )}

        {data && data.data.length === 0 && sourceFilter && (
          <div className="text-center py-12">
            {(() => {
              const config = getSourceConfig(sourceFilter);
              const EmptyIcon = config.icon;
              return (
                <>
                  <div className={cn('h-12 w-12 rounded-xl mx-auto mb-3 flex items-center justify-center', config.tint)}>
                    <EmptyIcon className={cn('h-6 w-6', config.iconColor)} aria-hidden="true" />
                  </div>
                  <p className="text-sm font-medium text-content-primary">
                    No {config.label} suggestions right now
                  </p>
                  <p className="text-xs text-content-secondary mt-1">
                    We surface issues here when detected during scans.
                  </p>
                </>
              );
            })()}
          </div>
        )}

        {isStale && data && (
          <div className="flex items-center gap-2 rounded-lg border border-status-warning/20 bg-status-warning/5 px-3 py-2 mb-3">
            <AlertTriangle className="h-3.5 w-3.5 text-status-warning shrink-0" aria-hidden="true" />
            <p className="text-xs text-content-secondary flex-1">
              Showing cached data. Having trouble reaching the server.
            </p>
            <button onClick={refresh} className="text-xs font-medium text-accent hover:underline shrink-0">
              Retry
            </button>
          </div>
        )}

        <div className={cn(
          'space-y-3 transition-opacity duration-150',
          isFetching && data ? 'opacity-60 pointer-events-none' : 'opacity-100',
        )} aria-live="polite" aria-relevant="removals additions">
          <AnimatePresence mode="popLayout">
            {(() => {
              const globalAcceptInProgress = [...actionsInProgress.values()].some(a => a === 'accepting');
              return data?.data.map((suggestion: AISuggestion) => (
                <FullSuggestionCard
                  key={suggestion.id}
                  suggestion={suggestion}
                  onAccept={handleAccept}
                  onCustomize={handleCustomize}
                  onDismiss={handleDismiss}
                  onSnooze={handleSnooze}
                  highlighted={scrollTargetRef.current === suggestion.id}
                  actionInProgress={actionsInProgress.get(suggestion.id) ?? null}
                  isRolledBack={rolledBackIds.has(suggestion.id)}
                  exitAction={exitActionsRef.current.get(suggestion.id) ?? null}
                  acceptDisabled={globalAcceptInProgress && !actionsInProgress.has(suggestion.id)}
                />
              ));
            })()}
          </AnimatePresence>
        </div>

        {data && data.hasMore && (
          <div className="mt-4 flex justify-center">
            <button
              onClick={() => setPage((p) => p + 1)}
              className="rounded-lg border border-edge px-4 py-2 text-xs font-medium text-content-primary hover:bg-surface-secondary"
            >
              Load more
            </button>
          </div>
        )}
      </div>

      {customizeSuggestion && (
        <CustomizeRuleSheet
          suggestion={customizeSuggestion}
          open={!!customizeSuggestion}
          onClose={() => setCustomizeSuggestion(null)}
          onAccepted={handleCustomizeAccepted}
        />
      )}
    </PageTransition>
  );
}
