'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { Lightbulb, RotateCw } from 'lucide-react';
import { usePoll } from '@/hooks/use-poll';
import { apiClient } from '@/lib/api-client';
import { safeLocalStorage } from '@/lib/safe-storage';
import { FullSuggestionCard } from '@/components/suggestions/full-suggestion-card';
import { CustomizeRuleSheet } from '@/components/suggestions/customize-rule-sheet';
import { PageTransition } from '@/components/ui/motion';
import type { AISuggestion, SuggestionListResponse, SuggestionSource } from '@tinyops/shared';

type SortOption = 'priority' | 'confidence' | 'newest';

export default function SuggestionsPage() {
  const [sourceFilter, setSourceFilter] = useState<SuggestionSource | undefined>();
  const [sort, setSort] = useState<SortOption>('priority');
  const [page, setPage] = useState(1);
  const scrollTargetRef = useRef<string | null>(null);

  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if (hash) scrollTargetRef.current = hash;
    safeLocalStorage.setItem('suggestions_last_visited', Date.now().toString());
  }, []);

  const fetchSuggestions = useCallback(async (): Promise<SuggestionListResponse> => {
    return apiClient.getSuggestions({ page, pageSize: 20, source: sourceFilter, sort });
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

  const handleAccept = useCallback(async (id: string) => {
    setData(data ? { ...data, data: data.data.filter((s: AISuggestion) => s.id !== id), activeCount: data.activeCount - 1, total: data.total - 1 } : null);
    await apiClient.acceptSuggestion(id);
  }, [data, setData]);

  const handleDismiss = useCallback(async (id: string, reason?: string) => {
    setData(data ? { ...data, data: data.data.filter((s: AISuggestion) => s.id !== id), activeCount: data.activeCount - 1, total: data.total - 1 } : null);
    await apiClient.dismissSuggestion(id, reason);
  }, [data, setData]);

  const handleSnooze = useCallback(async (id: string, days: 7 | 14 | 30) => {
    setData(data ? { ...data, data: data.data.filter((s: AISuggestion) => s.id !== id), activeCount: data.activeCount - 1, total: data.total - 1 } : null);
    await apiClient.snoozeSuggestion(id, days);
  }, [data, setData]);

  const [customizeSuggestion, setCustomizeSuggestion] = useState<AISuggestion | null>(null);

  const handleCustomize = useCallback((suggestion: AISuggestion) => {
    setCustomizeSuggestion(suggestion);
  }, []);

  const handleCustomizeAccepted = useCallback((ruleId: string) => {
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

        {loading && !data && (
          <div className="flex items-center justify-center py-16">
            <RotateCw className="h-5 w-5 animate-spin text-content-tertiary" />
          </div>
        )}

        {data && data.data.length === 0 && (
          <div className="rounded-xl border border-edge bg-surface-secondary/50 p-8 text-center">
            <Lightbulb className="h-8 w-8 text-content-tertiary mx-auto mb-3" />
            <p className="text-sm font-medium text-content-primary mb-1">Your setup looks healthy</p>
            <p className="text-xs text-content-secondary">
              We check periodically and will notify you if we spot something.
            </p>
          </div>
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
