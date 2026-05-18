'use client';

import { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Download, ShieldCheck, HelpCircle } from 'lucide-react';
import { NativeSelect } from '@/components/ui/native-select';
import { safeLocalStorage } from '@/lib/safe-storage';
import type { GapTimelineResponse, GapCause } from '@tinyops/shared';
import { presets } from '@/components/ui/motion';
import { CoverageRibbon } from '@/components/policies/coverage-ribbon';
import { GapSummaryGrid } from '@/components/policies/gap-summary-grid';
import { GapEventCard } from '@/components/policies/gap-event-card';
import { apiClient } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import { FullPageError } from '@/components/ui/full-page-error';
import { formatErrorForUser } from '@/lib/format-error';

type TimeRange = '24h' | '7d' | '30d';

const CAUSE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: 'All causes' },
  { value: 'circuit_breaker', label: 'Automatic pause' },
  { value: 'timeout_cluster', label: 'Timeout cluster' },
  { value: 'error_cluster', label: 'Check errors' },
  { value: 'api_failure', label: 'API unavailable' },
  { value: 'policy_paused_by_system', label: 'System paused' },
];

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

export default function PolicyGapsPage() {
  const [timeRange, setTimeRange] = useState<TimeRange>('7d');
  const [causeFilter, setCauseFilter] = useState<string>('');
  const [data, setData] = useState<GapTimelineResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [showTooltip, setShowTooltip] = useState(false);
  const [recheckLoadingId, setRecheckLoadingId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const dismissed = safeLocalStorage.getItem('tinyops:gaps-tooltip-dismissed');
    if (!dismissed) setShowTooltip(true);
  }, []);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setFetchError(null);
    try {
      const { from, to } = getDateRange(timeRange);
      const response = await apiClient.getEnforcementGapTimeline({
        from,
        to,
        cause: causeFilter || undefined,
      });
      setData(response);
    } catch (e) {
      setData(null);
      setFetchError(formatErrorForUser(e));
    } finally {
      setLoading(false);
    }
  }, [timeRange, causeFilter]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const handleRecheck = useCallback(async (gapId: string) => {
    setRecheckLoadingId(gapId);
    try {
      const { from, to } = getDateRange(timeRange);
      await apiClient.recheckGap(gapId, { from, to });
      await fetchData();
      toast.success('Recheck complete');
    } catch (e) {
      showErrorToast(e);
    } finally {
      setRecheckLoadingId(null);
    }
  }, [timeRange, fetchData]);

  const handleExport = useCallback(async () => {
    setExporting(true);
    try {
      const { from, to } = getDateRange(timeRange);
      const result = await apiClient.exportEnforcementGaps({ from, to, cause: causeFilter || undefined });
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
  }, [timeRange, causeFilter]);

  const dismissTooltip = () => {
    setShowTooltip(false);
    safeLocalStorage.setItem('tinyops:gaps-tooltip-dismissed', 'true');
  };

  const policyRows = data?.gaps
    ? Object.values(
        data.gaps.reduce((acc, gap) => {
          if (!acc[gap.policyId]) {
            acc[gap.policyId] = { policyId: gap.policyId, policyName: gap.policyName, gaps: [] };
          }
          acc[gap.policyId].gaps.push(gap);
          return acc;
        }, {} as Record<string, { policyId: string; policyName: string; gaps: typeof data.gaps }>),
      )
    : [];

  if (fetchError && !data) {
    return (
      <FullPageError
        title="Unable to load coverage gaps"
        detail={fetchError}
        onRetry={fetchData}
        retrying={loading}
      />
    );
  }

  return (
    <motion.div {...presets.page} className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <h1 className="text-lg font-semibold text-content-primary">Coverage gaps</h1>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-surface-secondary border border-edge">
            {(['24h', '7d', '30d'] as const).map((range) => (
              <button
                key={range}
                onClick={() => setTimeRange(range)}
                className={cn(
                  'px-3 py-1.5 text-xs font-medium rounded-md transition-colors',
                  timeRange === range
                    ? 'bg-accent/10 text-accent border border-accent/20'
                    : 'text-content-tertiary hover:text-content-secondary hover:bg-surface-tertiary',
                )}
              >
                {range}
              </button>
            ))}
          </div>
          <button
            onClick={handleExport}
            disabled={exporting || loading}
            className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md border border-edge bg-surface-secondary hover:bg-surface-secondary/80 text-content-secondary hover:text-content-primary disabled:opacity-50 transition-colors sm:w-auto w-full justify-center"
          >
            <Download className="h-3.5 w-3.5" />
            {exporting ? 'Exporting...' : 'Export'}
          </button>
        </div>
      </div>

      {/* First-visit tooltip */}
      {showTooltip && (
        <div className="rounded-lg border border-accent/20 bg-accent/5 px-4 py-3">
          <div className="flex items-start gap-2">
            <HelpCircle className="h-4 w-4 text-accent mt-0.5 flex-shrink-0" />
            <div className="space-y-1">
              <p className="text-xs text-content-secondary">Coverage gaps are periods when checks were temporarily skipped.</p>
              <p className="text-xs text-content-tertiary">PRs that merged during these windows were not verified against your policies. Use this page to identify and re-check affected PRs.</p>
            </div>
          </div>
          <button onClick={dismissTooltip} className="mt-2 text-xs text-accent hover:underline">Got it</button>
        </div>
      )}

      {/* Filters */}
      <div className="flex items-center gap-3">
        <NativeSelect
          value={causeFilter}
          onChange={(e) => setCauseFilter(e.target.value)}
          size="sm"
        >
          {CAUSE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </NativeSelect>
      </div>

      {/* Multi-policy ribbon */}
      {loading ? (
        <div className="h-[72px] w-full animate-pulse rounded-xl bg-surface-secondary/50" />
      ) : data && policyRows.length > 0 && (
        <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
          <div className="min-w-[480px]">
            <CoverageRibbon
              gaps={data.gaps}
              timeRange={data.timeRange}
              variant="multi"
              policyRows={policyRows}
              onGapClick={(gapId) => {
                const el = document.getElementById(`gap-${gapId}`);
                el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }}
            />
          </div>
        </div>
      )}

      {/* Summary */}
      {data && <GapSummaryGrid summary={data.summary} loading={loading} showPoliciesAffected />}

      {/* Gap count + list */}
      {!loading && data && data.gaps.length > 0 && (
        <div className="space-y-3">
          <p className="text-xs text-content-tertiary">
            Showing {Math.min(data.pagination.limit, data.gaps.length)} of {data.pagination.total} gaps
          </p>
          {data.gaps.map((gap, i) => (
            <GapEventCard
              key={gap.id}
              gap={gap}
              index={i}
              onRecheck={handleRecheck}
              recheckLoading={recheckLoadingId === gap.id}
            />
          ))}
        </div>
      )}

      {!loading && data && data.gaps.length === 0 && (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <div className="h-12 w-12 rounded-full bg-accent/10 flex items-center justify-center mb-4">
            <ShieldCheck className="h-6 w-6 text-accent" />
          </div>
          <h3 className="text-sm font-medium text-content-primary mb-1">No coverage gaps</h3>
          <p className="text-xs text-content-tertiary max-w-sm">
            All policies maintained full enforcement coverage in the selected time range.
          </p>
        </div>
      )}
    </motion.div>
  );
}
