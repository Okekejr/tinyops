'use client';

import { useCallback, useRef } from 'react';
import { AnimatePresence } from 'framer-motion';
import { Lightbulb } from 'lucide-react';
import Link from 'next/link';
import { usePoll } from '@/hooks/use-poll';
import { apiClient } from '@/lib/api-client';
import { CompactSuggestionCard } from '@/components/suggestions/compact-suggestion-card';
import type { AISuggestion, SuggestionListResponse } from '@tinyops/shared';

export function AISuggestionsWidget() {
  const removedIds = useRef<Set<string>>(new Set());

  const fetchSuggestions = useCallback(async (): Promise<SuggestionListResponse> => {
    return apiClient.getSuggestions({ pageSize: 4, sort: 'priority' });
  }, []);

  const { data, setData } = usePoll(fetchSuggestions, 60_000);

  const suggestions = data?.data.filter((s: AISuggestion) => !removedIds.current.has(s.id)) ?? [];
  const displayedSuggestions = suggestions.slice(0, 3);
  const totalActive = data?.activeCount ?? 0;

  const handleAccept = useCallback(async (id: string) => {
    removedIds.current.add(id);
    setData(data ? { ...data, data: data.data.filter((s: AISuggestion) => s.id !== id), activeCount: data.activeCount - 1 } : null);
    try {
      await apiClient.acceptSuggestion(id);
    } catch {
      removedIds.current.delete(id);
      setData(data);
    }
  }, [data, setData]);

  const handleDismiss = useCallback(async (id: string) => {
    removedIds.current.add(id);
    setData(data ? { ...data, data: data.data.filter((s: AISuggestion) => s.id !== id), activeCount: data.activeCount - 1 } : null);
    try {
      await apiClient.dismissSuggestion(id);
    } catch {
      removedIds.current.delete(id);
      setData(data);
    }
  }, [data, setData]);

  if (displayedSuggestions.length === 0) return null;

  const hasProblem = displayedSuggestions.some((s: AISuggestion) => s.category === 'problem');
  const sectionTitle = hasProblem ? 'Detected Issues' : 'Suggestions';

  return (
    <section aria-live="polite" className="col-span-full">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Lightbulb className="h-4 w-4 text-accent" />
          <h2 className="text-sm font-semibold text-content-primary">{sectionTitle}</h2>
          <span className="text-2xs text-content-tertiary">Based on your connected integrations</span>
        </div>
        {totalActive > 3 && (
          <Link href="/suggestions" className="text-2xs font-medium text-accent hover:underline">
            View all ({totalActive})
          </Link>
        )}
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        <AnimatePresence mode="popLayout">
          {displayedSuggestions.map((suggestion: AISuggestion) => (
            <CompactSuggestionCard
              key={suggestion.id}
              suggestion={suggestion}
              onAccept={handleAccept}
              onDismiss={handleDismiss}
            />
          ))}
        </AnimatePresence>
      </div>
    </section>
  );
}
