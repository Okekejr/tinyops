'use client';

import { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { X, AlertTriangle, CheckCircle, CloudOff } from 'lucide-react';

import { Skeleton } from '@/components/ui/skeleton';
import { Breadcrumbs } from '@/components/ui/breadcrumbs';
import { DependencyMap } from '@/components/integrations/dependency-map';
import { HealthTransitionHistory } from '@/components/integrations/health-transition-history';
import { UptimeBar } from '@/components/integrations/uptime-bar';
import { apiClient } from '@/lib/api-client';
import { logger } from '@/lib/logger';
import type { DependencyNode } from './dependency-map';
import type { ProviderInfo } from '@/lib/integration-providers';

interface HealthDetailProps {
  provider: ProviderInfo;
  healthy: boolean | undefined;
  onClose: () => void;
}

export function HealthDetail({ provider, healthy, onClose }: HealthDetailProps) {
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; });

  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, []);

  const [depDetails, setDepDetails] = useState<DependencyNode[] | null>(null);
  const [depError, setDepError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [uptimeData, setUptimeData] = useState<{ segments: Array<'healthy' | 'degraded' | 'unknown'>; uptimePercent: number; lastIncidentAt: string | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setDepDetails(null);
    setDepError(false);
    setRetrying(false);
    apiClient
      .getIntegrationDependencyDetails(provider.id)
      .then((data) => {
        if (cancelled) return;
        const nodes: DependencyNode[] = [];
        data.rules.forEach((r) => {
          const status: DependencyNode['status'] = r.mode === 'disabled' ? 'disabled' : 'active';
          nodes.push({
            id: r.id,
            type: 'rule',
            name: r.name,
            href: `/rules/${r.id}`,
            status,
          });
          if (r.hasSchedule) {
            nodes.push({
              id: `${r.id}-sched`,
              type: 'schedule',
              name: `${r.name} (schedule)`,
              href: `/rules/${r.id}`,
              status,
            });
          }
        });
        setDepDetails(nodes);
      })
      .catch(() => { if (!cancelled) setDepError(true); });
    apiClient
      .getIntegrationHealthTimeline(provider.id)
      .then((data) => { if (!cancelled) setUptimeData(data); })
      .catch((err) => { logger.error('Failed to load health detail', { err }); });
    return () => { cancelled = true; };
  }, [provider.id, retryCount]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        initial={{ y: 40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 40, opacity: 0 }}
        transition={{ type: 'spring', bounce: 0.1, duration: 0.35 }}
        className="w-full max-w-lg rounded-t-xl sm:rounded-xl border border-edge bg-surface-secondary max-h-[80vh] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
       <div className="overflow-y-auto max-h-[80vh]">
        {/* Breadcrumbs + Header */}
        <div className="sticky top-0 z-10 bg-surface-secondary border-b border-edge px-6 py-4">
          <Breadcrumbs items={[
            { label: 'Integrations', href: '/integrations' },
            { label: provider.name },
            { label: 'Health' },
          ]} className="mb-2" />
        </div>
        <div className="px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-surface-tertiary">
              <provider.icon className="h-4.5 w-4.5 text-content-primary" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-content-primary">{provider.name} Health</h3>
              <div className="flex items-center gap-1.5 mt-0.5">
                {healthy === true && <CheckCircle className="h-3 w-3 text-success" />}
                {healthy === false && <AlertTriangle className="h-3 w-3 text-danger" />}
                <span className="text-2xs text-content-tertiary">
                  {healthy === undefined ? 'Checking...' : healthy ? 'All systems operational' : 'Issues detected'}
                </span>
              </div>
            </div>
          </div>
          <button onClick={onClose} className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-surface-tertiary transition-colors">
            <X className="h-4 w-4 text-content-tertiary" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Status breakdown */}
          {healthy === false && (
            <div className="rounded-lg border border-danger/20 bg-danger/[0.02] p-4 space-y-2">
              <h4 className="text-xs font-medium text-danger">Issue Details</h4>
              <p className="text-2xs text-content-tertiary">
                The integration health check detected issues. This could be caused by an expired token, rate limiting, or network problems. Try updating your credentials.
              </p>
            </div>
          )}

          {/* Dependencies */}
          <div>
            <h4 className="text-xs font-medium text-content-primary mb-2">Dependencies</h4>
            {depError ? (
              <motion.div
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2 }}
                className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-edge/30 px-4 py-6 text-center"
              >
                <CloudOff className="h-5 w-5 text-content-tertiary" />
                <p className="text-sm text-content-secondary">Couldn&apos;t load dependency details</p>
                <p className="text-2xs text-content-tertiary">Check your connection or try again.</p>
                <button
                  onClick={() => { setDepError(false); setRetrying(true); setRetryCount((c) => c + 1); }}
                  className="mt-1 text-2xs text-accent hover:text-accent-hover transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-offset-2 rounded-sm"
                >
                  {retrying ? 'Retrying...' : 'Retry'}
                </button>
              </motion.div>
            ) : depDetails === null ? (
              <Skeleton width={180} height={12} />
            ) : depDetails.filter((d) => d.type === 'rule').length > 0 ? (
              <p className="text-2xs text-content-tertiary">
                Connected to{' '}
                <span className="text-content-secondary font-medium">
                  {depDetails.filter((d) => d.type === 'rule').length} rules
                </span>
                {depDetails.filter((d) => d.type === 'schedule').length > 0 && (
                  <>
                    {' '}and{' '}
                    <span className="text-content-secondary font-medium">
                      {depDetails.filter((d) => d.type === 'schedule').length} schedules
                    </span>
                  </>
                )}
              </p>
            ) : (
              <p className="text-2xs text-content-tertiary">No rules or schedules depend on this integration yet.</p>
            )}
          </div>

          {/* Health transition history */}
          <HealthTransitionHistory provider={provider.id} />

          {/* 30-day uptime */}
          {uptimeData && (
            <div>
              <h4 className="text-xs font-medium text-content-primary mb-2">30-Day Uptime</h4>
              <UptimeBar
                provider={provider.name}
                segments={uptimeData.segments}
                uptimePercent={uptimeData.uptimePercent}
                lastIncidentAt={uptimeData.lastIncidentAt}
              />
            </div>
          )}

          {/* Dependency map */}
          <div>
            <h4 className="text-xs font-medium text-content-primary mb-3">Dependency Map</h4>
            <DependencyMap provider={provider} dependencies={depDetails} error={depError} />
          </div>
        </div>
       </div>
      </motion.div>
    </motion.div>
  );
}
