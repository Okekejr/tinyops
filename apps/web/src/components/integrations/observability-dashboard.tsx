'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Activity, Shield, RefreshCw, Link2, X } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { useSearchParams, useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { deriveHealthState, HEALTH_STATE_CONFIG, isStale } from '@/lib/health-state';
import { ConfidenceMeter } from '@/components/health/confidence-meter';
import { ImprovementBanner } from '@/components/health/improvement-banner';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusPulse } from '@/components/ui/status-pulse';
import { UptimeBarIncident as UptimeBar } from './uptime-bar';
import { IncidentTimeline } from './incident-timeline';
import { Disclosure } from '@/components/ui/disclosure';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { formatRelativeTime } from '@/lib/format-relative-time';
import { timing } from '@/components/ui/motion';
import Link from 'next/link';

type HealthOverview = Awaited<ReturnType<typeof apiClient.getIntegrationHealthOverview>>;

function getStatusCopy(overall: string, integrations: HealthOverview['integrations']): string {
  const providers = integrations.map(i => i.provider.charAt(0).toUpperCase() + i.provider.slice(1));
  switch (overall) {
    case 'healthy': return `${providers.join(', ')} — all connected`;
    case 'degraded': {
      const unhealthyNames = integrations
        .filter(i => i.healthy === false)
        .map(i => i.provider.charAt(0).toUpperCase() + i.provider.slice(1));
      return unhealthyNames.length > 0
        ? `${unhealthyNames[0]} connection is slow`
        : `${providers[0]} connection is slow`;
    }
    case 'critical': {
      const criticalNames = integrations
        .filter(i => i.healthy === false)
        .map(i => i.provider.charAt(0).toUpperCase() + i.provider.slice(1));
      return `${criticalNames.slice(0, 2).join(' and ')} are not responding`;
    }
    case 'unknown': return 'Pending first health check';
    default: return '';
  }
}

const POLL_INTERVAL_MS = 60_000;
const CACHE_VERSION = 2;

function getCachedHealth(key: string): HealthOverview | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const { data, timestamp, version } = JSON.parse(raw);
    if (version !== CACHE_VERSION) { localStorage.removeItem(key); return null; }
    if (Date.now() - timestamp > 5 * 60 * 1000) return null;
    return data;
  } catch { return null; }
}

function setCachedHealth(key: string, data: HealthOverview): void {
  try {
    localStorage.setItem(key, JSON.stringify({ data, timestamp: Date.now(), version: CACHE_VERSION }));
  } catch { /* quota exceeded */ }
}

export function ObservabilityDashboard() {
  const { data: session } = useSession();
  const searchParams = useSearchParams();
  const router = useRouter();
  const activeFilter = searchParams.get('filter') as 'unverified' | 'stale' | null;
  const orgId = (session as { user?: { orgId?: string } })?.user?.orgId ?? '';
  const CACHE_KEY = `tinyops:health-overview-cache:${orgId}`;

  const [data, setData] = useState<HealthOverview | null>(() => getCachedHealth(CACHE_KEY));
  const [loading, setLoading] = useState(true);
  const [isRevalidating, setIsRevalidating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastRefreshed, setLastRefreshed] = useState<number>(Date.now());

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
      setLastRefreshed(Date.now());
    } catch {
      if (!hasDataRef.current) setError('Failed to load health data');
    } finally {
      setIsRevalidating(false);
      setLoading(false);
    }
  }, [CACHE_KEY]);

  useEffect(() => {
    fetchData();
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') fetchData();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [fetchData]);

  useEffect(() => {
    const handler = () => {
      localStorage.removeItem(CACHE_KEY);
      fetchData();
    };
    window.addEventListener('tinyops:integrations-changed', handler);
    return () => window.removeEventListener('tinyops:integrations-changed', handler);
  }, [CACHE_KEY, fetchData]);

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

  const statusCopy = getStatusCopy(data.overall, data.integrations);

  const verifiedCount = data.integrations.filter(i => i.healthy !== null && i.lastCheckedAt && !isStale(i.lastCheckedAt)).length;
  const staleCount = data.integrations.filter(i => i.lastCheckedAt && isStale(i.lastCheckedAt)).length;
  const unverifiedCount = data.integrations.filter(i => i.healthy === null).length;

  return (
    <div className="relative space-y-4">
      {isRevalidating && (
        <div className="absolute inset-x-0 top-0 h-0.5 overflow-hidden rounded-t-xl">
          <motion.div
            className="h-full w-full bg-gradient-to-r from-transparent via-accent/40 to-transparent"
            animate={{ x: ['-100%', '100%'] }}
            transition={{ duration: 1.5, repeat: Infinity, ease: 'linear' }}
          />
        </div>
      )}
      <ImprovementBanner />
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* System Status */}
        <Card variant="interactive" padding="none" className="col-span-1 md:col-span-2 p-6">
          <div className="flex items-center gap-4">
            <StatusPulse status={data.overall === 'healthy' ? 'success' : data.overall === 'unknown' ? 'inactive' : data.overall === 'degraded' ? 'warning' : 'critical'} size="lg" />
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
            <span className="text-2xs text-content-tertiary uppercase tracking-wider">
              30-Day System Uptime
              <InfoTooltip text="How often all your integrations were working together. If multiple services went down at the same time, that counts as one disruption period." />
            </span>
            <AnimatePresence mode="wait">
              <motion.span
                key={data.uptimePercent30d.toFixed(1)}
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 6 }}
                transition={timing.micro}
                className="text-2xl font-semibold text-content-primary tabular-nums"
              >
                {data.uptimePercent30d.toFixed(1)}%
              </motion.span>
            </AnimatePresence>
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
          {data.perProviderUptime && <PerProviderSection uptime={data.perProviderUptime} />}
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
          <div className="flex items-center justify-between mt-3">
            <button
              onClick={fetchData}
              disabled={isRevalidating}
              className="text-xs text-accent hover:text-accent/80 transition-colors disabled:opacity-50"
            >
              Refresh now
            </button>
            <span className="text-2xs text-content-tertiary">
              Updated {formatRelativeTime(new Date(lastRefreshed).toISOString())}
            </span>
          </div>
        </Card>
      </div>

      {/* Filter Bar */}
      {activeFilter && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-surface-tertiary/50 border border-edge">
          <span className="text-2xs text-content-secondary">
            Showing: <span className="font-medium text-content-primary capitalize">{activeFilter}</span>
          </span>
          <button
            onClick={() => router.replace('/integrations?tab=health')}
            className="ml-auto text-content-tertiary hover:text-content-secondary transition-colors"
            aria-label="Clear filter"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Integration Cards */}
      {(() => {
        const filtered = data.integrations.filter((integration) => {
          if (!activeFilter) return true;
          const state = deriveHealthState(integration.healthy, integration.lastCheckedAt);
          return state === activeFilter;
        });
        if (filtered.length === 0 && activeFilter) {
          return (
            <div className="py-8 text-center">
              <p className="text-xs text-content-secondary">No integrations match this filter</p>
              <button
                onClick={() => router.replace('/integrations?tab=health')}
                className="mt-2 text-xs text-accent hover:underline"
              >
                Clear filter
              </button>
            </div>
          );
        }
        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {filtered.map((integration) => {
              const state = deriveHealthState(integration.healthy, integration.lastCheckedAt);
              const { pulseStatus, label } = HEALTH_STATE_CONFIG[state];
              return (
                <Card key={integration.provider} variant="interactive" padding="none" className="p-4">
                  <div className="flex items-center gap-3">
                    <StatusPulse status={pulseStatus} size="sm" />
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
                      state === 'healthy' ? 'bg-success/10 text-success'
                        : state === 'unhealthy' ? 'bg-danger/10 text-danger'
                        : 'bg-surface-tertiary text-content-secondary',
                    )}>
                      {label}
                    </span>
                  </div>
                </Card>
              );
            })}
          </div>
        );
      })()}

      {/* Confidence Meter */}
      <ConfidenceMeter
        verifiedCount={verifiedCount}
        totalCount={data.integrations.length}
        staleCount={staleCount}
        unverifiedCount={unverifiedCount}
        freezeWindowsEnforced={true}
      />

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

function PerProviderSection({ uptime }: { uptime: Record<string, number> }) {
  const providers = Object.entries(uptime);
  const showAll = providers.length <= 5;

  const ProviderBreakdown = () => (
    <div className="space-y-1.5">
      {providers.map(([provider, percent]) => (
        <Link key={provider} href={`/integrations/${provider}/health`} className="flex items-center gap-2 hover:bg-surface-tertiary/30 rounded px-1 -mx-1 transition-colors">
          <span className="text-2xs text-content-secondary capitalize w-16 truncate">{provider}</span>
          <div
            className="flex-1 h-1.5 rounded-full bg-surface-tertiary overflow-hidden"
            role="progressbar"
            aria-valuenow={Math.round(percent)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`${provider} uptime: ${percent.toFixed(1)}%`}
          >
            <div
              className="h-full rounded-full bg-success transition-all duration-500"
              style={{ width: `${percent}%` }}
            />
          </div>
          <span className="text-2xs font-mono text-content-tertiary w-12 text-right">
            {percent.toFixed(1)}%
          </span>
        </Link>
      ))}
    </div>
  );

  return (
    <div className="mt-3">
      {showAll ? (
        <>
          <p className="text-2xs text-content-tertiary font-medium mb-1.5">Per-Integration Uptime</p>
          <ProviderBreakdown />
        </>
      ) : (
        <Disclosure
          trigger={`Per-integration breakdown (${providers.length} integrations)`}
          triggerClassName="text-2xs text-content-tertiary hover:text-content-secondary transition-colors"
        >
          <ProviderBreakdown />
        </Disclosure>
      )}
    </div>
  );
}
