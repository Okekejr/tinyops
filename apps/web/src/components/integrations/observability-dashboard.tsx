'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Activity, Shield, ChevronRight, ChevronDown, RefreshCw, Link2 } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { apiClient } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusPulse } from '@/components/ui/status-pulse';
import { UptimeBarIncident as UptimeBar } from './uptime-bar';
import { IncidentTimeline } from './incident-timeline';

type HealthOverview = Awaited<ReturnType<typeof apiClient.getIntegrationHealthOverview>>;

const STATUS_COPY: Record<string, (providers: string[]) => string> = {
  healthy: (providers) => `${providers.join(', ')} — all connected`,
  degraded: (providers) => {
    const unhealthy = providers.filter((_, i) => i === 0);
    return `${unhealthy[0]} connection is slow`;
  },
  critical: (providers) => `${providers.slice(0, 2).join(' and ')} are not responding`,
};

const POLL_INTERVAL_MS = 60_000;

function getCachedHealth(key: string): HealthOverview | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const { data, timestamp } = JSON.parse(raw);
    if (Date.now() - timestamp > 5 * 60 * 1000) return null;
    return data;
  } catch { return null; }
}

function setCachedHealth(key: string, data: HealthOverview): void {
  try {
    localStorage.setItem(key, JSON.stringify({ data, timestamp: Date.now() }));
  } catch { /* quota exceeded */ }
}

export function ObservabilityDashboard() {
  const { data: session } = useSession();
  const orgId = (session as { user?: { orgId?: string } })?.user?.orgId ?? '';
  const CACHE_KEY = `tinyops:health-overview-cache:${orgId}`;

  const [data, setData] = useState<HealthOverview | null>(() => getCachedHealth(CACHE_KEY));
  const [loading, setLoading] = useState(true);
  const [isRevalidating, setIsRevalidating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasDataRef = useRef(data !== null);
  useEffect(() => { hasDataRef.current = data !== null; }, [data]);

  const fetchData = useCallback(async () => {
    if (hasDataRef.current) setIsRevalidating(true);
    else setLoading(true);

    try {
      const fresh = await apiClient.getIntegrationHealthOverview();
      setData(fresh);
      setCachedHealth(CACHE_KEY, fresh);
      setError(null);
    } catch {
      if (!hasDataRef.current) setError('Failed to load health data');
    } finally {
      setIsRevalidating(false);
      setLoading(false);
    }
  }, [CACHE_KEY]);

  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [fetchData]);

  if (loading && !data) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-40 rounded-xl" />
        ))}
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <Activity className="h-10 w-10 text-content-quaternary mb-3" />
        <p className="text-sm text-content-secondary">{error ?? 'No data available'}</p>
        <button onClick={fetchData} className="mt-3 text-xs text-accent hover:underline">
          Try again
        </button>
      </div>
    );
  }

  if (data.integrations.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <Link2 className="h-10 w-10 text-content-quaternary mb-3" />
        <p className="text-sm text-content-secondary">Connect an integration to start tracking health</p>
        <a href="/integrations" className="mt-3 text-xs text-accent hover:underline">
          Go to Integrations
        </a>
      </div>
    );
  }

  const hasNoHealthData = data.integrations.every(i => i.lastCheckedAt === null);
  if (hasNoHealthData) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <Activity className="h-10 w-10 text-content-quaternary mb-3 animate-pulse" />
        <p className="text-sm text-content-secondary">Collecting data...</p>
        <p className="text-xs text-content-tertiary mt-1">
          Health metrics will appear after your first scheduled check (~30 minutes)
        </p>
      </div>
    );
  }

  const providers = data.integrations.map(i => i.provider.charAt(0).toUpperCase() + i.provider.slice(1));
  const unhealthyProviders = data.integrations.filter(i => !i.healthy).map(i => i.provider.charAt(0).toUpperCase() + i.provider.slice(1));

  const statusCopy = data.overall === 'healthy'
    ? STATUS_COPY.healthy(providers)
    : data.overall === 'degraded'
      ? `${unhealthyProviders[0]} connection is slow`
      : `${unhealthyProviders.slice(0, 2).join(' and ')} are not responding`;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* System Status */}
        <Card variant="interactive" padding="none" className="col-span-1 md:col-span-2 p-6">
          <div className="flex items-center gap-4">
            <StatusPulse status={data.overall === 'healthy' ? 'success' : data.overall === 'degraded' ? 'warning' : 'critical'} size="lg" />
            <div>
              <h3 className="text-sm font-medium text-content-primary capitalize">{data.overall}</h3>
              <p className="text-xs text-content-secondary mt-0.5">{statusCopy}</p>
              <p className="text-2xs text-content-tertiary mt-1">
                {data.integrations.length} connection{data.integrations.length !== 1 ? 's' : ''} monitored
              </p>
            </div>
          </div>
        </Card>

        {/* Uptime */}
        <Card variant="interactive" padding="none" className="p-6">
          <div className="flex items-baseline justify-between mb-3">
            <span className="text-2xs text-content-tertiary uppercase tracking-wider">30d Uptime</span>
            <motion.span
              className="text-2xl font-semibold text-content-primary"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.4 }}
            >
              {data.uptimePercent30d.toFixed(1)}%
            </motion.span>
          </div>
          <UptimeBar incidents={data.recentIncidents} />
          <div className="flex items-center gap-3 mt-2">
            <span className="flex items-center gap-1 text-[10px] text-content-tertiary">
              <span className="h-2 w-2 rounded-sm bg-success" /> Healthy
            </span>
            <span className="flex items-center gap-1 text-[10px] text-content-tertiary">
              <span className="h-2 w-2 rounded-sm bg-warning" /> Partial
            </span>
            <span className="flex items-center gap-1 text-[10px] text-content-tertiary">
              <span className="h-2 w-2 rounded-sm bg-danger" /> Down
            </span>
          </div>
        </Card>

        {/* Refresh */}
        <Card variant="interactive" padding="none" className="p-6 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-2xs text-content-tertiary uppercase tracking-wider">Health Checks</span>
            {isRevalidating && (
              <span className="text-2xs text-content-tertiary animate-pulse">updating...</span>
            )}
          </div>
          <div className="flex items-center gap-2 mt-2">
            <RefreshCw className={cn('h-3.5 w-3.5 text-content-tertiary', isRevalidating && 'animate-spin')} />
            <span className="text-xs text-content-secondary">Every 30 minutes</span>
          </div>
          <button
            onClick={fetchData}
            disabled={isRevalidating}
            className="mt-3 text-xs text-accent hover:text-accent/80 transition-colors self-start disabled:opacity-50"
          >
            Refresh now
          </button>
        </Card>
      </div>

      {/* Integration Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {data.integrations.map((integration) => (
          <Card key={integration.provider} variant="interactive" padding="none" className="p-4">
            <div className="flex items-center gap-3">
              <StatusPulse
                status={integration.healthy ? 'success' : 'critical'}
                size="sm"
              />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-content-primary capitalize truncate">
                  {integration.provider}
                </p>
                <p className="text-2xs text-content-tertiary">
                  {integration.lastCheckedAt
                    ? `Checked ${Math.round((Date.now() - integration.lastCheckedAt) / 60000)}m ago`
                    : 'Pending first check'}
                </p>
              </div>
              <span className={cn(
                'text-2xs px-2 py-0.5 rounded-full',
                integration.healthy
                  ? 'bg-success/10 text-success'
                  : 'bg-danger/10 text-danger',
              )}>
                {integration.healthy ? 'Healthy' : 'Unhealthy'}
              </span>
            </div>
          </Card>
        ))}
      </div>

      {/* Recent Incidents */}
      <Card variant="interactive" padding="none" className="p-6">
        <h3 className="text-sm font-medium text-content-primary mb-4">Recent Incidents</h3>
        {data.recentIncidents.length === 0 ? (
          <div className="flex items-center gap-3 py-4">
            <Shield className="h-5 w-5 text-success/60" />
            <span className="text-xs text-content-secondary">
              No incidents recorded — your integrations have been stable
            </span>
          </div>
        ) : (
          <IncidentTimeline incidents={data.recentIncidents} />
        )}
      </Card>
    </div>
  );
}
