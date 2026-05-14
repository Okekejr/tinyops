'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Download, ShieldCheck, Clock, AlertTriangle } from 'lucide-react';
import type { GapTimelineResponse } from '@tinyops/shared';
import { presets } from '@/components/ui/motion';
import { CoverageRibbon } from './coverage-ribbon';
import { GapSummaryGrid } from './gap-summary-grid';
import { GapEventCard } from './gap-event-card';
import { apiClient } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';

interface CoverageGapsTabProps {
  policyId: string;
  policyName: string;
}

type TimeRange = '24h' | '7d' | '30d';

function getDateRange(range: TimeRange): { from: string; to: string } {
  const to = new Date();
  const from = new Date();
  switch (range) {
    case '24h': from.setHours(from.getHours() - 24); break;
    case '7d': from.setDate(from.getDate() - 7); break;
    case '30d': from.setDate(from.getDate() - 30); break;
  }
  return { from: from.toISOString(), to: to.toISOString() };
}

export function CoverageGapsTab({ policyId, policyName }: CoverageGapsTabProps) {
  const [timeRange, setTimeRange] = useState<TimeRange>('7d');
  const [data, setData] = useState<GapTimelineResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [recheckLoadingId, setRecheckLoadingId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const scrollTargetRef = useRef<string | null>(null);

  const fetchData = useCallback(async (range: TimeRange) => {
    setLoading(true);
    setError(null);
    try {
      const { from, to } = getDateRange(range);
      const response = await apiClient.getPolicyGaps(policyId, { from, to });
      setData(response);
    } catch (err) {
      setError('Could not load coverage gap data');
    } finally {
      setLoading(false);
    }
  }, [policyId]);

  useEffect(() => {
    fetchData(timeRange);
  }, [timeRange, fetchData]);

  useEffect(() => {
    if (!loading && scrollTargetRef.current) {
      const el = document.getElementById(`gap-${scrollTargetRef.current}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add('ring-2', 'ring-status-warning/40');
        setTimeout(() => el.classList.remove('ring-2', 'ring-status-warning/40'), 1500);
      }
      scrollTargetRef.current = null;
    }
  }, [loading, data]);

  const handleGapClick = useCallback((gapId: string) => {
    const el = document.getElementById(`gap-${gapId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('ring-2', 'ring-status-warning/40');
      setTimeout(() => el.classList.remove('ring-2', 'ring-status-warning/40'), 1500);
    }
  }, []);

  const handleRecheck = useCallback(async (gapId: string) => {
    if (!data) return;
    setRecheckLoadingId(gapId);
    try {
      const { from, to } = getDateRange(timeRange);
      await apiClient.recheckGap(gapId, { from, to });
      await fetchData(timeRange);
      toast.success('Recheck complete');
    } catch (e) {
      showErrorToast(e);
    } finally {
      setRecheckLoadingId(null);
    }
  }, [data, timeRange, fetchData]);

  const handleExport = useCallback(async () => {
    setExporting(true);
    try {
      const { from, to } = getDateRange(timeRange);
      const result = await apiClient.exportEnforcementGaps({ from, to, policyId });
      const blob = new Blob([result.csv], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = result.filename;
      a.click();
      URL.revokeObjectURL(url);
      toast.success('CSV export ready', { description: result.filename });
    } catch (e) {
      showErrorToast(e, { onRetry: handleExport });
    } finally {
      setExporting(false);
    }
  }, [timeRange, policyId]);

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <div className="h-12 w-12 rounded-full bg-status-danger/10 flex items-center justify-center mb-4">
          <AlertTriangle className="h-6 w-6 text-status-danger" />
        </div>
        <h3 className="text-sm font-medium text-content-primary mb-1">Could not load coverage gap data</h3>
        <button
          onClick={() => fetchData(timeRange)}
          className="mt-3 text-sm text-accent hover:underline"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!loading && data && data.gaps.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <div className="h-12 w-12 rounded-full bg-accent/10 flex items-center justify-center mb-4">
          <ShieldCheck className="h-6 w-6 text-accent" />
        </div>
        <h3 className="text-sm font-medium text-content-primary mb-1">Full enforcement coverage</h3>
        <p className="text-xs text-content-tertiary max-w-sm">
          No coverage gaps detected in the selected time range. Every PR was verified against this policy.
        </p>
        <button
          onClick={() => setTimeRange('30d')}
          className="mt-3 text-sm text-accent hover:underline"
        >
          Try 30-day range
        </button>
      </div>
    );
  }

  return (
    <AnimatePresence mode="wait">
      <motion.div key={timeRange} {...presets.dashboardBlur} className="space-y-4">
        {!loading && data && (
          <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
            Coverage gaps: {data.gaps.length} gap{data.gaps.length !== 1 ? 's' : ''} detected in the last {timeRange}, {data.summary.totalAffectedPRs} PRs merged unverified
          </div>
        )}
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-surface-secondary/50 border border-edge">
            {(['24h', '7d', '30d'] as const).map((range) => (
              <button
                key={range}
                onClick={() => setTimeRange(range)}
                className={cn(
                  'px-3 py-1 text-xs font-medium rounded-md transition-colors',
                  timeRange === range
                    ? 'bg-surface-primary text-content-primary shadow-sm'
                    : 'text-content-tertiary hover:text-content-secondary',
                )}
              >
                {range}
              </button>
            ))}
          </div>
          <button
            onClick={handleExport}
            disabled={exporting || loading}
            className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md border border-edge bg-surface-secondary hover:bg-surface-secondary/80 text-content-secondary hover:text-content-primary disabled:opacity-50 transition-colors"
          >
            <Download className="h-3.5 w-3.5" />
            {exporting ? 'Exporting...' : 'Export CSV'}
          </button>
        </div>

        {/* Ribbon */}
        {loading ? (
          <div className="h-[72px] w-full animate-pulse rounded-xl bg-surface-secondary/50" />
        ) : data && (
          <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
            <div className="min-w-[480px]">
              <CoverageRibbon
                gaps={data.gaps}
                timeRange={data.timeRange}
                onGapClick={handleGapClick}
              />
            </div>
          </div>
        )}

        {/* Summary Grid */}
        {loading ? (
          <div className="grid grid-cols-3 gap-3">
            <div className="h-[80px] animate-pulse rounded-xl bg-surface-secondary/50" />
            <div className="h-[80px] animate-pulse rounded-xl bg-surface-secondary/50" />
            <div className="h-[80px] animate-pulse rounded-xl bg-surface-secondary/50" />
          </div>
        ) : data && (
          <GapSummaryGrid summary={data.summary} />
        )}

        {/* Gap cards */}
        {loading ? (
          <div className="space-y-3">
            <div className="h-[120px] animate-pulse rounded-xl bg-surface-secondary/50" />
            <div className="h-[120px] animate-pulse rounded-xl bg-surface-secondary/50" />
          </div>
        ) : data && (
          <div className="space-y-3" aria-live="polite">
            {data.gaps.map((gap, i) => (
              <GapEventCard
                key={gap.id}
                gap={gap}
                index={i}
                onRecheck={handleRecheck}
                recheckLoading={recheckLoadingId === gap.id}
                showGuidance={i === 0}
              />
            ))}
          </div>
        )}
      </motion.div>
    </AnimatePresence>
  );
}
