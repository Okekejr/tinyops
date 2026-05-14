'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { AlertTriangle, RefreshCw, ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { apiClient } from '@/lib/api-client';
import { formatErrorForUser } from '@/lib/format-error';
import { useRepoContext } from '@/contexts/repo-context';
import { ScopeBadge } from '@/components/dashboard/scope-badge';
import type { DashboardAnalytics } from '@tinyops/shared';
import { PageTransition, StaggerList, StaggerItem } from '@/components/ui/motion';
import { Button } from '@/components/ui/button';
import { StatCard } from '@/components/dashboard/stat-card';
import { SavingsBanner } from '@/components/dashboard/savings-banner';
import { ExecutionChart } from '@/components/dashboard/execution-chart';
import { UsageBars } from '@/components/dashboard/usage-bars';
import { PeriodToggle, type Period } from '@/components/dashboard/period-toggle';
import { cn } from '@/lib/utils';
import { safeLocalStorage } from '@/lib/safe-storage';

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

const STORAGE_KEY = 'tinyops-period';

export default function AnalyticsPage() {
  const { activeRepo } = useRepoContext();
  const [period, setPeriodState] = useState<Period>(() => {
    if (typeof window === 'undefined') return '7d';
    const stored = safeLocalStorage.getItem(STORAGE_KEY);
    if (stored === '24h' || stored === '7d' || stored === '30d') return stored as Period;
    return '7d';
  });
  const setPeriod = useCallback((p: Period) => {
    setPeriodState(p);
    safeLocalStorage.setItem(STORAGE_KEY, p);
  }, []);
  const [data, setData] = useState<DashboardAnalytics | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [justRefreshed, setJustRefreshed] = useState(false);
  const [showProgress, setShowProgress] = useState(false);
  const dataRef = useRef<DashboardAnalytics | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const pulseTimeoutRef = useRef<ReturnType<typeof setTimeout>>();
  const progressTimerRef = useRef<ReturnType<typeof setTimeout>>();

  const fetchData = useCallback((isInitial: boolean) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (isInitial && !dataRef.current) setInitialLoading(true);
    else if (isInitial) setUpdating(true);
    setRefreshing(true);
    setError(null);

    apiClient.getDashboardAnalytics(period, activeRepo ?? undefined)
      .then((res) => {
        const prevData = dataRef.current;
        dataRef.current = res;
        setData(res);
        setError(null);

        if (!isInitial && prevData) {
          const dataChanged = JSON.stringify(res) !== JSON.stringify(prevData);
          if (dataChanged) {
            setJustRefreshed(true);
            clearTimeout(pulseTimeoutRef.current);
            pulseTimeoutRef.current = setTimeout(() => setJustRefreshed(false), 500);
          }
        }
      })
      .catch((e) => {
        if (e instanceof DOMException && e.name === 'AbortError') return;
        if (!dataRef.current) setError(formatErrorForUser(e));
      })
      .finally(() => {
        setInitialLoading(false);
        setUpdating(false);
        setRefreshing(false);
      });
  }, [period, activeRepo]);

  useEffect(() => {
    fetchData(true);
  }, [fetchData]);

  useEffect(() => {
    const interval = setInterval(() => fetchData(false), 60_000);
    return () => clearInterval(interval);
  }, [fetchData]);

  useEffect(() => {
    if (updating) {
      progressTimerRef.current = setTimeout(() => setShowProgress(true), 800);
    } else {
      clearTimeout(progressTimerRef.current);
      setShowProgress(false);
    }
    return () => clearTimeout(progressTimerRef.current);
  }, [updating]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      clearTimeout(pulseTimeoutRef.current);
    };
  }, []);

  const o = data?.overview;

  if (error && !data) {
    return (
      <PageTransition>
        <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-danger/10">
            <AlertTriangle className="h-6 w-6 text-danger" />
          </div>
          <p className="text-sm text-content-secondary">{error}</p>
          <Button variant="secondary" size="sm" onClick={() => fetchData(true)}>
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </Button>
        </div>
      </PageTransition>
    );
  }

  return (
    <PageTransition>
      <ScopeBadge />
      <div className="flex items-center justify-between mb-8">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Link href="/dashboard" className="text-content-tertiary hover:text-content-secondary transition-colors">
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <h2 className="text-xl font-semibold text-content-primary tracking-tight">Analytics</h2>
          </div>
          <p className="text-sm text-content-tertiary mt-1">Your automation performance at a glance</p>
        </div>
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => fetchData(false)}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
            Refresh
          </Button>
          <PeriodToggle value={period} onChange={setPeriod} />
        </div>
      </div>

      <div className={cn('transition-opacity duration-200', updating && showProgress && 'opacity-60')} aria-busy={initialLoading || updating}>
        {data?.degraded && (
          <div className="flex items-center gap-2 rounded-lg border border-warning/20 bg-warning/5 px-3 py-2 mb-3">
            <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0" />
            <p className="text-xs text-content-secondary">
              Some metrics are approximate due to high data volume. Full calculation completes shortly.
            </p>
          </div>
        )}
        {updating && showProgress && (
          <>
            <div className="h-0.5 w-full bg-surface-tertiary overflow-hidden rounded-full mb-2">
              <div className="h-full w-1/3 bg-accent rounded-full animate-progress-slide" />
            </div>
            <p className="text-xs text-content-tertiary mb-3">Loading analytics...</p>
          </>
        )}

        <StaggerList className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <StaggerItem>
            <StatCard
              label="Executions"
              value={initialLoading ? '' : (o?.totalExecutions ?? 0).toLocaleString()}
              currentValue={o?.totalExecutions}
              previousValue={o?.previousTotal}
              loading={initialLoading}
              justRefreshed={justRefreshed}
            />
          </StaggerItem>
          <StaggerItem>
            <StatCard
              label="Success Rate"
              value={initialLoading ? '' : `${o?.successRate ?? 0}%`}
              currentValue={o?.successRate}
              previousValue={o?.previousSuccessRate}
              loading={initialLoading}
              justRefreshed={justRefreshed}
            />
          </StaggerItem>
          <StaggerItem>
            <StatCard
              label="Avg Duration"
              value={initialLoading ? '' : formatDuration(o?.avgDurationMs ?? 0)}
              currentValue={o?.avgDurationMs}
              previousValue={o?.previousAvgDurationMs}
              loading={initialLoading}
              justRefreshed={justRefreshed}
            />
          </StaggerItem>
          <StaggerItem>
            <StatCard
              label="Time Saved"
              value={initialLoading ? '' : `${((o?.estimatedTimeSavedMin ?? 0) / 60).toFixed(1)}h`}
              currentValue={o?.estimatedTimeSavedMin}
              previousValue={o?.previousTimeSavedMin}
              loading={initialLoading}
              justRefreshed={justRefreshed}
            />
          </StaggerItem>
        </StaggerList>

        <div className="mb-6">
          <SavingsBanner
            timeSavedMin={o?.estimatedTimeSavedMin ?? 0}
            executionCount={o?.totalExecutions ?? 0}
            loading={initialLoading}
          />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-4">
          <ExecutionChart
            data={data?.trend ?? []}
            loading={initialLoading}
          />
          <UsageBars
            usage={data?.usage ?? { plan: 'free', rules: { used: 0, limit: 5 }, executionsToday: { used: 0, limit: 100 }, integrations: { used: 0, limit: 2 } }}
            loading={initialLoading}
          />
        </div>
      </div>
    </PageTransition>
  );
}
