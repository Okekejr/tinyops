'use client';

import { useCallback, useRef, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { Lightbulb } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';
import { usePoll } from '@/hooks/use-poll';
import { apiClient, ApiError } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { CompactSuggestionCard } from '@/components/suggestions/compact-suggestion-card';
import type { AISuggestion, SuggestionListResponse } from '@tinyops/shared';

export function AISuggestionsWidget() {
  const removedIds = useRef<Set<string>>(new Set());
  const [widgetAction, setWidgetAction] = useState<{ id: string; type: 'accepting' | 'dismissing' } | null>(null);

  const fetchSuggestions = useCallback(async (): Promise<SuggestionListResponse> => {
    return apiClient.getSuggestions({ pageSize: 4, sort: 'priority' });
  }, []);

  const { data, setData } = usePoll(fetchSuggestions, 60_000);

  const suggestions = data?.data.filter((s: AISuggestion) => !removedIds.current.has(s.id)) ?? [];
  const displayedSuggestions = suggestions.slice(0, 3);
  const totalActive = data?.activeCount ?? 0;

  const handleAccept = useCallback(async (id: string) => {
    if (widgetAction) return;
    setWidgetAction({ id, type: 'accepting' });

    const removedItem = data?.data.find((s: AISuggestion) => s.id === id);

    removedIds.current.add(id);
    setData(prev => prev ? {
      ...prev,
      data: prev.data.filter((s: AISuggestion) => s.id !== id),
      activeCount: prev.activeCount - 1,
    } : null);

    try {
      await apiClient.acceptSuggestion(id);
      toast.success('Rule created in observe mode');
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.status === 409)) {
        toast('This suggestion is no longer available');
      } else {
        removedIds.current.delete(id);
        if (removedItem) {
          setData(prev => prev ? {
            ...prev,
            data: [...prev.data, removedItem],
            activeCount: prev.activeCount + 1,
          } : null);
        }
        showErrorToast(error);
      }
    } finally {
      setWidgetAction(null);
    }
  }, [data, setData, widgetAction]);

  const handleDismiss = useCallback(async (id: string) => {
    if (widgetAction) return;
    setWidgetAction({ id, type: 'dismissing' });

    const removedItem = data?.data.find((s: AISuggestion) => s.id === id);

    removedIds.current.add(id);
    setData(prev => prev ? {
      ...prev,
      data: prev.data.filter((s: AISuggestion) => s.id !== id),
      activeCount: prev.activeCount - 1,
    } : null);

    try {
      await apiClient.dismissSuggestion(id);
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.status === 409)) {
        toast('This suggestion is no longer available');
      } else {
        removedIds.current.delete(id);
        if (removedItem) {
          setData(prev => prev ? {
            ...prev,
            data: [...prev.data, removedItem],
            activeCount: prev.activeCount + 1,
          } : null);
        }
        showErrorToast(error);
      }
    } finally {
      setWidgetAction(null);
    }
  }, [data, setData, widgetAction]);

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
              actionInProgress={
                widgetAction?.id === suggestion.id ? widgetAction.type : null
              }
            />
          ))}
        </AnimatePresence>
      </div>
    </section>
  );
}
