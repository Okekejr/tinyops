'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { Lightbulb } from 'lucide-react';
import { toast } from 'sonner';
import { usePoll } from '@/hooks/use-poll';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { safeLocalStorage } from '@/lib/safe-storage';
import { FullSuggestionCard } from '@/components/suggestions/full-suggestion-card';
import { CustomizeRuleSheet } from '@/components/suggestions/customize-rule-sheet';
import { InlineError } from '@/components/ui/inline-error';
import { StaleDataBanner } from '@/components/ui/stale-indicator';
import { TimeoutSkeleton } from '@/components/ui/timeout-skeleton';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import { PageTransition } from '@/components/ui/motion';
import type { AISuggestion, SuggestionListResponse, SuggestionSource } from '@tinyops/shared';

type SortOption = 'priority' | 'confidence' | 'newest';

function SuggestionsLoadingSkeleton() {
  return (
    <div className="space-y-3">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="rounded-xl border border-edge p-4 space-y-3">
          <div className="flex items-start gap-3">
            <Skeleton className="h-10 w-10 rounded-lg" />
            <div className="space-y-2 flex-1">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-3 w-64" />
            </div>
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-7 w-20 rounded-md" />
            <Skeleton className="h-7 w-32 rounded-md" />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function SuggestionsPage() {
  const [sourceFilter, setSourceFilter] = useState<SuggestionSource | undefined>();
  const [sort, setSort] = useState<SortOption>('priority');
  const [page, setPage] = useState(1);
  const [loadingIds, setLoadingIds] = useState<Set<string>>(new Set());
  const scrollTargetRef = useRef<string | null>(null);
  const actionInFlight = useRef<Set<string>>(new Set());

  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if (hash) scrollTargetRef.current = hash;
    safeLocalStorage.setItem('suggestions_last_visited', Date.now().toString());
  }, []);

  const fetchSuggestions = useCallback(async (): Promise<SuggestionListResponse> => {
    return apiClient.getSuggestions({ page, pageSize: 20, source: sourceFilter, sort });
  }, [page, sourceFilter, sort]);

  const { data, setData, loading, error, refresh, isStale, lastSuccessAt } = usePoll(fetchSuggestions, 60_000);

  useEffect(() => {
    if (scrollTargetRef.current && data?.data.length) {
      const el = document.getElementById(scrollTargetRef.current);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        scrollTargetRef.current = null;
      }
    }
  }, [data]);

  const handleAccept = useCallback(async (id: string) => {
    if (actionInFlight.current.has(id)) return;
    actionInFlight.current.add(id);
    setLoadingIds((prev) => new Set(prev).add(id));
    const previous = data;
    setData(data ? { ...data, data: data.data.filter((s: AISuggestion) => s.id !== id), activeCount: data.activeCount - 1, total: data.total - 1 } : null);
    try {
      await apiClient.acceptSuggestion(id);
      toast.success('Suggestion accepted', {
        id: 'suggestion-action',
        action: {
          label: 'Undo',
          onClick: () => {
            setData(previous);
            refresh();
          },
        },
        duration: 5000,
      });
    } catch (err) {
      setData(previous);
      showErrorToast(err, { onRetry: () => handleAccept(id) });
    } finally {
      actionInFlight.current.delete(id);
      setLoadingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }, [data, setData, refresh]);

  const handleDismiss = useCallback(async (id: string, reason?: string) => {
    if (actionInFlight.current.has(id)) return;
    actionInFlight.current.add(id);
    setLoadingIds((prev) => new Set(prev).add(id));
    const previous = data;
    setData(data ? { ...data, data: data.data.filter((s: AISuggestion) => s.id !== id), activeCount: data.activeCount - 1, total: data.total - 1 } : null);
    try {
      await apiClient.dismissSuggestion(id, reason);
      toast.success('Suggestion dismissed', {
        id: 'suggestion-action',
        action: {
          label: 'Undo',
          onClick: () => {
            setData(previous);
            refresh();
          },
        },
        duration: 5000,
      });
    } catch (err) {
      setData(previous);
      showErrorToast(err, { onRetry: () => handleDismiss(id, reason) });
    } finally {
      actionInFlight.current.delete(id);
      setLoadingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }, [data, setData, refresh]);

  const handleSnooze = useCallback(async (id: string, days: 7 | 14 | 30) => {
    if (actionInFlight.current.has(id)) return;
    actionInFlight.current.add(id);
    setLoadingIds((prev) => new Set(prev).add(id));
    const previous = data;
    setData(data ? { ...data, data: data.data.filter((s: AISuggestion) => s.id !== id), activeCount: data.activeCount - 1, total: data.total - 1 } : null);
    try {
      await apiClient.snoozeSuggestion(id, days);
      toast.success(`Snoozed for ${days} days`, {
        id: 'suggestion-action',
        action: {
          label: 'Undo',
          onClick: () => {
            setData(previous);
            refresh();
          },
        },
        duration: 5000,
      });
    } catch (err) {
      setData(previous);
      showErrorToast(err, { onRetry: () => handleSnooze(id, days) });
    } finally {
      actionInFlight.current.delete(id);
      setLoadingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }, [data, setData, refresh]);

  const [customizeSuggestion, setCustomizeSuggestion] = useState<AISuggestion | null>(null);

  const handleCustomize = useCallback((suggestion: AISuggestion) => {
    setCustomizeSuggestion(suggestion);
  }, []);

  // onAccepted only fires after the sheet confirms server success — removal is safe
  const handleCustomizeAccepted = useCallback((_ruleId: string) => {
    if (customizeSuggestion && data) {
      setData({ ...data, data: data.data.filter((s: AISuggestion) => s.id !== customizeSuggestion.id), activeCount: data.activeCount - 1, total: data.total - 1 });
    }
    setCustomizeSuggestion(null);
  }, [customizeSuggestion, data, setData]);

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

        <StaleDataBanner visible={isStale} onRetry={refresh} context="Suggestions" lastSuccessAt={lastSuccessAt} />

        {loading && !data && !error && (
          <TimeoutSkeleton>
            <SuggestionsLoadingSkeleton />
          </TimeoutSkeleton>
        )}

        {error !== null && !data && (
          <InlineError
            message="Couldn't load suggestions"
            detail="Check your connection and try again. If this persists, your integrations may need reconnecting."
            onRetry={refresh}
            recoveryUrl="/integrations"
            recoveryLabel="Check integrations"
          />
        )}

        {data && data.data.length === 0 && (
          <EmptyState
            icon={<Lightbulb className="h-5 w-5 text-content-tertiary" />}
            title="No suggestions right now"
            description="We analyze your integrations periodically. Connect more services or check back later."
            action={{ label: 'View integrations', onClick: () => { window.location.href = '/integrations'; } }}
          />
        )}

        <div className="space-y-3">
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
                isLoading={loadingIds.has(suggestion.id)}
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
