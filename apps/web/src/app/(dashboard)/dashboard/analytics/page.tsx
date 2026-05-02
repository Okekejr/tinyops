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

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export default function AnalyticsPage() {
  const { activeRepo } = useRepoContext();
  const [period, setPeriod] = useState<'7d' | '30d'>('7d');
  const [data, setData] = useState<DashboardAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const fetchingRef = useRef(false);

  const fetchData = useCallback((showLoading = false) => {
    if (fetchingRef.current) return;
    fetchingRef.current = true;
    if (showLoading) setLoading(true);
    setRefreshing(true);
    setError(null);

    apiClient.getDashboardAnalytics(period, activeRepo ?? undefined)
      .then((res) => {
        setData(res);
        setError(null);
      })
      .catch((e) => {
        setError(formatErrorForUser(e));
      })
      .finally(() => {
        setLoading(false);
        setRefreshing(false);
        fetchingRef.current = false;
      });
  }, [period, activeRepo]);

  useEffect(() => {
    fetchData(true);
  }, [fetchData]);

  useEffect(() => {
    const interval = setInterval(() => fetchData(false), 60_000);
    return () => clearInterval(interval);
  }, [fetchData]);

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
          <PeriodToggle value={period} onChange={(v) => setPeriod(v as '7d' | '30d')} periods={['7d', '30d']} />
        </div>
      </div>

      <StaggerList className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StaggerItem>
          <StatCard
            label="Executions"
            value={loading ? '' : (o?.totalExecutions ?? 0).toLocaleString()}
            currentValue={o?.totalExecutions}
            previousValue={o?.previousTotal}
            loading={loading}
          />
        </StaggerItem>
        <StaggerItem>
          <StatCard
            label="Success Rate"
            value={loading ? '' : `${o?.successRate ?? 0}%`}
            currentValue={o?.successRate}
            previousValue={o?.previousSuccessRate}
            loading={loading}
          />
        </StaggerItem>
        <StaggerItem>
          <StatCard
            label="Avg Duration"
            value={loading ? '' : formatDuration(o?.avgDurationMs ?? 0)}
            currentValue={o?.avgDurationMs}
            previousValue={o?.previousAvgDurationMs}
            loading={loading}
          />
        </StaggerItem>
        <StaggerItem>
          <StatCard
            label="Time Saved"
            value={loading ? '' : `${((o?.estimatedTimeSavedMin ?? 0) / 60).toFixed(1)}h`}
            currentValue={o?.estimatedTimeSavedMin}
            previousValue={o?.previousTimeSavedMin}
            loading={loading}
          />
        </StaggerItem>
      </StaggerList>

      <div className="mb-6">
        <SavingsBanner
          timeSavedMin={o?.estimatedTimeSavedMin ?? 0}
          executionCount={o?.totalExecutions ?? 0}
          loading={loading}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-4">
        <ExecutionChart
          data={data?.trend ?? []}
          loading={loading}
        />
        <UsageBars
          usage={data?.usage ?? { plan: 'free', rules: { used: 0, limit: 5 }, executionsToday: { used: 0, limit: 100 }, integrations: { used: 0, limit: 2 } }}
          loading={loading}
        />
      </div>
    </PageTransition>
  );
}
