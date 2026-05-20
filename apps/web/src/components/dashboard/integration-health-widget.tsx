'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Activity, RefreshCw } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { StatusPulse } from '@/components/ui/status-pulse';
import { WidgetDataError } from '@/components/dashboard/widget-data-error';
import { FreshnessIndicator } from '@/components/ui/freshness-indicator';
import { usePollingInterval } from '@/hooks/use-polling-interval';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api-client';

type HealthOverview = Awaited<ReturnType<typeof apiClient.getIntegrationHealthOverview>>;

export function IntegrationHealthWidget() {
  const [data, setData] = useState<HealthOverview | null>(null);
  const [error, setError] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [lastSuccessAt, setLastSuccessAt] = useState<Date | null>(null);
  const [pulse, setPulse] = useState(false);
  const [isFetching, setIsFetching] = useState(false);
  const isFirstLoad = useRef(true);
  const router = useRouter();

  const fetchData = useCallback(async () => {
    setIsFetching(true);
    try {
      const result = await apiClient.getIntegrationHealthOverview();
      setData(result);
      setError(false);
      setLastSuccessAt(new Date());
    } catch (e) {
      setError(true);
      throw e;
    } finally {
      setIsFetching(false);
      setRetrying(false);
    }
  }, []);

  useEffect(() => {
    if (lastSuccessAt) {
      if (isFirstLoad.current) {
        isFirstLoad.current = false;
        return;
      }
      setPulse(true);
      const t = setTimeout(() => setPulse(false), 600);
      return () => clearTimeout(t);
    }
  }, [lastSuccessAt]);

  const handleRetry = useCallback(() => {
    setRetrying(true);
    fetchData();
  }, [fetchData]);

  usePollingInterval(fetchData, 30_000, { lastSuccessAt });

  useEffect(() => {
    window.addEventListener('tinyops:integrations-changed', fetchData);
    return () => window.removeEventListener('tinyops:integrations-changed', fetchData);
  }, [fetchData]);

  if (error && !data) {
    return <WidgetDataError label="integration health" onRetry={handleRetry} retrying={retrying} />;
  }

  if (!data || data.integrations.length === 0) return null;

  const providers = data.integrations.map(i => i.provider.charAt(0).toUpperCase() + i.provider.slice(1));
  const unhealthy = data.integrations.filter(i => i.healthy === false);

  const lastCheckedAt = data.integrations
    .map(i => i.lastCheckedAt)
    .filter(Boolean)
    .sort((a, b) => (b ?? 0) - (a ?? 0))[0];

  const minutesAgo = lastCheckedAt ? Math.round((Date.now() - lastCheckedAt) / 60000) : null;

  const statusText = data.overall === 'healthy'
    ? `${providers.join(', ')} — all connected`
    : data.overall === 'unknown'
      ? 'Pending verification'
      : data.overall === 'degraded'
        ? `${unhealthy[0]?.provider ? unhealthy[0].provider.charAt(0).toUpperCase() + unhealthy[0].provider.slice(1) : 'Integration'} needs attention`
        : `${unhealthy.length} integrations need attention`;

  const pulseStatus = data.overall === 'healthy'
    ? 'active' as const
    : data.overall === 'unknown'
      ? 'inactive' as const
      : data.overall === 'critical'
        ? 'critical' as const
        : 'warning' as const;

  return (
    <Card
      variant="interactive"
      padding="none"
      className={cn('p-4 cursor-pointer', pulse && 'freshness-pulse')}
      onClick={() => router.push('/integrations?tab=health')}
      aria-busy={isFetching}
      aria-label="Integration health status"
    >
      <div className="flex items-center gap-3">
        <StatusPulse status={pulseStatus} size="sm" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <Activity className="h-3.5 w-3.5 text-content-tertiary" />
            <span className="text-xs font-medium text-content-primary">Integrations</span>
          </div>
          <p className="text-2xs text-content-secondary mt-0.5 truncate" aria-live="polite" aria-atomic="true">{statusText}</p>
          {minutesAgo !== null && (
            <p className="text-[10px] text-content-quaternary mt-0.5">
              Last checked: {minutesAgo}m ago
            </p>
          )}
        </div>
        <div className="flex flex-col items-end gap-1 shrink-0">
          <div className="flex items-center gap-1">
            <FreshnessIndicator lastUpdated={lastSuccessAt} />
            {isFetching && !isFirstLoad.current && (
              <RefreshCw className="h-2.5 w-2.5 text-content-quaternary animate-spin" />
            )}
          </div>
          {error && data && (
            <span className="text-[10px] text-warning">refresh failed</span>
          )}
          {data.overall !== 'healthy' && (
            <span className="text-2xs text-accent hover:underline">Check status</span>
          )}
        </div>
      </div>
    </Card>
  );
}
