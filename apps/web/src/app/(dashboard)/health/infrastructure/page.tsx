'use client';

import { useEffect } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { usePoll } from '@/hooks/use-poll';
import { apiClient } from '@/lib/api-client';
import { InfraConfidenceGauge } from '@/components/infrastructure/infra-confidence-gauge';
import { RateLimiterCard } from '@/components/infrastructure/rate-limiter-card';
import { CacheHealthCard } from '@/components/infrastructure/cache-health-card';
import { InfraTimeline } from '@/components/infrastructure/infra-timeline';
import { RefreshCw, Server, AlertTriangle } from 'lucide-react';
import { motion } from 'framer-motion';
import type { InfraHealthDetail } from '@tinyops/shared';

export default function InfrastructurePage() {
  const { data: session } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (session && session.user.orgRole !== 'owner' && session.user.orgRole !== 'admin') {
      router.replace('/health');
    }
  }, [session, router]);

  const { data, loading, error, refresh, isStale } = usePoll<InfraHealthDetail>(
    () => apiClient.getInfrastructureHealth(),
    30_000,
  );

  if (session && session.user.orgRole !== 'owner' && session.user.orgRole !== 'admin') {
    return null;
  }

  if (loading && !data) {
    return <LoadingSkeleton />;
  }

  if (error && !data) {
    return (
      <div className="p-6">
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-6 text-center">
          <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-amber-400" />
          <p className="text-sm text-content-primary">Could not load infrastructure health.</p>
          <p className="mt-1 text-xs text-content-tertiary">The system may still be operating normally.</p>
          <button
            onClick={refresh}
            className="mt-4 rounded-md bg-surface-secondary px-4 py-2 text-xs text-content-primary hover:bg-surface-tertiary transition-colors"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="space-y-6 p-6">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <InfraConfidenceGauge score={data.infraConfidence} size={48} />
          <div>
            <h1 className="text-lg font-semibold text-content-primary">Infrastructure Health</h1>
            <p className="text-sm text-content-tertiary">{data.infraConfidenceLabel}</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {isStale && (
            <span className="text-2xs text-content-tertiary">Data may be outdated</span>
          )}
          <button
            onClick={refresh}
            className="flex items-center gap-1.5 rounded-md border border-edge px-3 py-1.5 text-xs text-content-secondary hover:bg-surface-secondary transition-colors"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </header>

      <div className={isStale ? 'opacity-70' : ''}>
        <section>
          <h2 className="mb-3 text-sm font-medium text-content-secondary">Rate Limiters</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.rateLimiters.map((limiter, i) => (
              <motion.div
                key={limiter.name}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, delay: i * 0.05, ease: [0.25, 0.46, 0.45, 0.94] }}
              >
                <RateLimiterCard limiter={limiter} />
              </motion.div>
            ))}
          </div>
        </section>

        <section className="mt-6">
          <h2 className="mb-3 text-sm font-medium text-content-secondary">Caches</h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {data.caches.map((cache, i) => (
              <motion.div
                key={cache.name}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, delay: i * 0.05 + 0.1, ease: [0.25, 0.46, 0.45, 0.94] }}
              >
                <CacheHealthCard cache={cache} />
              </motion.div>
            ))}
          </div>
        </section>

        <section className="mt-6">
          <h2 className="mb-3 text-sm font-medium text-content-secondary">Event Timeline</h2>
          <InfraTimeline events={data.events} />
        </section>

        <section className="mt-6 flex items-center gap-4 rounded-lg border border-edge/50 bg-surface-secondary/50 px-4 py-3">
          <div className="flex items-center gap-2 text-xs text-content-tertiary">
            <Server className="h-3.5 w-3.5" />
            <span>Redis: {data.redisConnected ? 'connected' : 'disconnected'}</span>
            {data.redisLatencyMs !== null && (
              <span className="text-content-quaternary">({data.redisLatencyMs}ms)</span>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

function LoadingSkeleton() {
  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center gap-4">
        <div className="h-12 w-12 animate-pulse rounded-full bg-surface-secondary" />
        <div className="space-y-2">
          <div className="h-5 w-48 animate-pulse rounded bg-surface-secondary" />
          <div className="h-3 w-32 animate-pulse rounded bg-surface-secondary" />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3].map(i => (
          <div key={i} className="h-28 animate-pulse rounded-lg border border-edge/30 bg-surface-secondary" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3].map(i => (
          <div key={i} className="h-32 animate-pulse rounded-lg border border-edge/30 bg-surface-secondary" />
        ))}
      </div>
    </div>
  );
}
