'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Lightbulb, RotateCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { usePoll } from '@/hooks/use-poll';
import { apiClient, ApiError } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { safeLocalStorage } from '@/lib/safe-storage';
import { FullSuggestionCard } from '@/components/suggestions/full-suggestion-card';
import { SessionCompleteState } from '@/components/suggestions/session-complete-state';
import { CustomizeRuleSheet } from '@/components/suggestions/customize-rule-sheet';
import { PageTransition } from '@/components/ui/motion';
import type { AISuggestion, SuggestionListResponse, SuggestionSource } from '@tinyops/shared';

type SortOption = 'priority' | 'confidence' | 'newest';
type ActionType = 'accepting' | 'dismissing' | 'snoozing';

const SESSION_COMPLETE_DELAY_MS = 300;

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

  // Session action tracking
  const sessionActionsRef = useRef({ accepted: 0, dismissed: 0, snoozed: 0 });
  const [showSessionComplete, setShowSessionComplete] = useState(false);
  const sessionCompleteDelayRef = useRef<ReturnType<typeof setTimeout>>();

  const handleSessionDismiss = useCallback(() => setShowSessionComplete(false), []);

  // Timer tracking for cleanup
  const pendingTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  // Focus management
  const lastRemovedIndexRef = useRef<number>(-1);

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
      if (sessionCompleteDelayRef.current) clearTimeout(sessionCompleteDelayRef.current);
    };
  }, []);

  const fetchSuggestions = useCallback(async (): Promise<SuggestionListResponse> => {
    const result = await apiClient.getSuggestions({ page, pageSize: 20, source: sourceFilter, sort });

    // Clean up expired entries
    const now = Date.now();
    for (const [rid, ts] of recentlyRemovedRef.current) {
      if (now - ts > REMOVAL_GRACE_PERIOD) recentlyRemovedRef.current.delete(rid);
    }

    // Filter out recently-removed items to prevent flicker during undo window
    if (recentlyRemovedRef.current.size > 0) {
      const filtered = result.data.filter(
        (s: AISuggestion) => !recentlyRemovedRef.current.has(s.id)
      );
      return {
        ...result,
        data: filtered,
        activeCount: result.activeCount - (result.data.length - filtered.length),
      };
    }

    return result;
  }, [page, sourceFilter, sort]);

  const { data, setData, loading } = usePoll(fetchSuggestions, 60_000);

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

  // Detect "just cleared all" OR "suggestions reappeared" (undo/poll)
  useEffect(() => {
    if (!data) return;

    const isEmpty = data.data.length === 0 && !data.hasMore && page === 1;
    const isUnfiltered = sourceFilter === undefined;
    const { accepted, dismissed, snoozed } = sessionActionsRef.current;
    const hasActions = accepted + dismissed + snoozed > 0;

    if (isEmpty && isUnfiltered && hasActions && !showSessionComplete) {
      sessionCompleteDelayRef.current = setTimeout(() => {
        setShowSessionComplete(true);
        window.dispatchEvent(new Event('tinyops:suggestions-cleared'));
      }, SESSION_COMPLETE_DELAY_MS);
    } else if (showSessionComplete && (!isEmpty || !isUnfiltered)) {
      if (sessionCompleteDelayRef.current) clearTimeout(sessionCompleteDelayRef.current);
      setShowSessionComplete(false);
    }

    return () => {
      if (sessionCompleteDelayRef.current) clearTimeout(sessionCompleteDelayRef.current);
    };
  }, [data, showSessionComplete, sourceFilter, page]);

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
      sessionActionsRef.current.accepted++;
      toast.success('Rule created in observe mode', {
        action: { label: 'View', onClick: () => router.push(`/rules/${result.ruleId}`) },
      });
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
        sessionActionsRef.current.accepted++;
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
        sessionActionsRef.current.accepted++;
        toast('This suggestion was already handled');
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
    sessionActionsRef.current.dismissed++;

    try {
      await apiClient.dismissSuggestion(id, reason);
      toast('Dismissed', {
        action: {
          label: 'Undo',
          onClick: () => {
            if (removedItem) {
              setData(prev => {
                if (!prev) return prev;
                const copy = [...prev.data];
                copy.splice(Math.min(removedIndex, copy.length), 0, removedItem!);
                return { ...prev, data: copy, activeCount: prev.activeCount + 1, total: prev.total + 1 };
              });
              recentlyRemovedRef.current.delete(id);
              if (sessionActionsRef.current.dismissed > 0) sessionActionsRef.current.dismissed--;
            }
            apiClient.restoreSuggestion(id).catch(e => {
              recentlyRemovedRef.current.set(id, Date.now());
              sessionActionsRef.current.dismissed++;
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
        recentlyRemovedRef.current.delete(id);
        if (sessionActionsRef.current.dismissed > 0) sessionActionsRef.current.dismissed--;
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
    sessionActionsRef.current.snoozed++;

    try {
      await apiClient.snoozeSuggestion(id, days);
      const resumeDate = new Date();
      resumeDate.setDate(resumeDate.getDate() + days);
      toast(`Snoozed for ${days} days`, {
        description: `Will resurface ${resumeDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`,
        action: {
          label: 'Undo',
          onClick: () => {
            if (removedItem) {
              setData(prev => {
                if (!prev) return prev;
                const copy = [...prev.data];
                copy.splice(Math.min(removedIndex, copy.length), 0, removedItem!);
                return { ...prev, data: copy, activeCount: prev.activeCount + 1, total: prev.total + 1 };
              });
              recentlyRemovedRef.current.delete(id);
              if (sessionActionsRef.current.snoozed > 0) sessionActionsRef.current.snoozed--;
            }
            apiClient.restoreSuggestion(id).catch(e => {
              recentlyRemovedRef.current.set(id, Date.now());
              sessionActionsRef.current.snoozed++;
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
        recentlyRemovedRef.current.delete(id);
        if (sessionActionsRef.current.snoozed > 0) sessionActionsRef.current.snoozed--;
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

  const [customizeSuggestion, setCustomizeSuggestion] = useState<AISuggestion | null>(null);

  const handleCustomize = useCallback((suggestion: AISuggestion) => {
    setCustomizeSuggestion(suggestion);
  }, []);

  // handleCustomizeAccepted — FIX stale closure
  const handleCustomizeAccepted = useCallback((ruleId: string) => {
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
      sessionActionsRef.current.accepted++;
      toast.success('Rule created in observe mode', {
        action: { label: 'View', onClick: () => router.push(`/rules/${ruleId}`) },
      });
    }
    setCustomizeSuggestion(null);
  }, [customizeSuggestion, setData, router]);

  const sources: { value: SuggestionSource | undefined; label: string }[] = [
    { value: undefined, label: 'All' },
    { value: 'github', label: 'GitHub' },
    { value: 'vercel', label: 'Vercel' },
    { value: 'supabase', label: 'Supabase' },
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
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1">
            {sources.map((s) => (
              <button
                key={s.label}
                onClick={() => { setSourceFilter(s.value); setPage(1); }}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  sourceFilter === s.value
                    ? 'bg-accent text-white'
                    : 'bg-surface-secondary text-content-secondary hover:text-content-primary'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortOption)}
            className="ml-auto rounded-lg border border-edge bg-surface-primary px-3 py-1.5 text-xs text-content-primary"
          >
            {sortOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </div>

        {loading && !data && (
          <div className="flex items-center justify-center py-16">
            <RotateCw className="h-5 w-5 animate-spin text-content-tertiary" />
          </div>
        )}

        {data && data.data.length === 0 && (
          <AnimatePresence mode="wait" initial={false}>
            {showSessionComplete ? (
              <SessionCompleteState
                key="session-complete"
                accepted={sessionActionsRef.current.accepted}
                dismissed={sessionActionsRef.current.dismissed}
                snoozed={sessionActionsRef.current.snoozed}
                onDismiss={handleSessionDismiss}
              />
            ) : (
              <motion.div
                key="healthy"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.3 }}
                className="rounded-xl border border-edge bg-surface-secondary/50 p-6 sm:p-8 text-center"
              >
                <motion.div layoutId="empty-state-icon" className="mx-auto mb-3 flex h-8 w-8 items-center justify-center rounded-2xl">
                  <Lightbulb className="h-8 w-8 text-content-tertiary" />
                </motion.div>
                <p className="text-sm font-medium text-content-primary mb-1">Your setup looks healthy</p>
                <p className="text-xs text-content-secondary">
                  We check periodically and will notify you if we spot something.
                </p>
              </motion.div>
            )}
          </AnimatePresence>
        )}

        <div className="space-y-3" aria-live="polite" aria-relevant="removals additions">
          <AnimatePresence mode="popLayout">
            {data?.data.map((suggestion: AISuggestion) => (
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
              />
            ))}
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
