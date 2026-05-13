'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { CheckCircle, AlertTriangle, XCircle, RefreshCw, Activity, CreditCard, Bell, GitPullRequest, Github, Server } from 'lucide-react';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { PageTransition } from '@/components/ui/motion';
import { formatRelativeTime } from '@/lib/format-relative-time';
import { ShieldCheck } from 'lucide-react';

interface CombinedHealth {
  status: string;
  webhooks: { acceptRate: number; queueDepth: number };
  billing: { lastEventAt: string | null; syncStatus: string };
  notifications: { sendRate: number | null; pending: number };
  prHealth: { monitoringStatus: string };
  github: { rateRemaining: number; status: string };
  infrastructure: { redis: string; database: string; rateLimiter: string };
  processorHealth: Record<string, { status: string; lastBeatAt: string | null }>;
  suppression?: { status: 'healthy' | 'degraded'; cacheStats: { size: number; fillRatio: number } };
  reliability?: { score: number | null; successCount: number; totalCount: number; periodDays: number };
  schedulerConnected?: boolean;
  reconciliation?: { status: string; processedCount: number; totalOrgs: number } | null;
}

type ServiceStatus = 'healthy' | 'degraded' | 'critical' | 'unknown';

function getOverallStatus(health: CombinedHealth | null): ServiceStatus {
  if (!health) return 'unknown';
  if (health.status === 'critical') return 'critical';
  if (health.status === 'degraded') return 'degraded';
  return 'healthy';
}

function StatusIcon({ status, className }: { status: ServiceStatus; className?: string }) {
  switch (status) {
    case 'healthy':
      return <CheckCircle className={cn('text-emerald-400', className)} />;
    case 'degraded':
      return <AlertTriangle className={cn('text-amber-400', className)} />;
    case 'critical':
      return <XCircle className={cn('text-red-400', className)} />;
    default:
      return <Activity className={cn('text-content-tertiary', className)} />;
  }
}

const STATUS_LABELS: Record<ServiceStatus, string> = {
  healthy: 'All Systems Operational',
  degraded: 'Partial Degradation',
  critical: 'Major Outage',
  unknown: 'Unable to determine',
};

const STATUS_COLORS: Record<ServiceStatus, string> = {
  healthy: 'from-emerald-500/20 to-transparent',
  degraded: 'from-amber-500/20 to-transparent',
  critical: 'from-red-500/20 to-transparent',
  unknown: 'from-white/5 to-transparent',
};

const STATUS_TEXT_COLORS: Record<ServiceStatus, string> = {
  healthy: 'from-emerald-300 to-emerald-500',
  degraded: 'from-amber-300 to-amber-500',
  critical: 'from-red-300 to-red-500',
  unknown: 'from-content-secondary to-content-tertiary',
};

interface ServiceCard {
  name: string;
  icon: React.ComponentType<{ className?: string }>;
  status: ServiceStatus;
  metric: string;
  detail: string;
  href?: string;
}

function buildCards(health: CombinedHealth): ServiceCard[] {
  return [
    {
      name: 'Webhook Processing',
      icon: Activity,
      status: health.webhooks.acceptRate > 95 ? 'healthy' : health.webhooks.acceptRate > 80 ? 'degraded' : 'critical',
      metric: `${health.webhooks.acceptRate.toFixed(1)}%`,
      detail: `Queue: ${health.webhooks.queueDepth}`,
    },
    {
      name: 'Billing Sync',
      icon: CreditCard,
      status: health.billing.syncStatus === 'synced' ? 'healthy' : 'degraded',
      metric: health.billing.syncStatus,
      detail: health.billing.lastEventAt ? `Last: ${formatRelativeTime(health.billing.lastEventAt)}` : 'No events',
    },
    {
      name: 'Notifications',
      icon: Bell,
      status: health.suppression?.status === 'degraded' ? 'degraded'
        : health.notifications.sendRate === null ? 'healthy'
        : health.notifications.sendRate > 98 ? 'healthy'
        : health.notifications.sendRate > 90 ? 'degraded' : 'critical',
      metric: health.notifications.sendRate !== null ? `${health.notifications.sendRate}%` : 'N/A',
      detail: health.suppression?.status === 'degraded'
        ? 'Delivered — some may repeat'
        : `${health.notifications.pending} pending`,
    },
    {
      name: 'PR Health',
      icon: GitPullRequest,
      status: health.prHealth.monitoringStatus === 'active' ? 'healthy'
        : health.prHealth.monitoringStatus === 'broken' ? 'critical' : 'degraded',
      metric: health.prHealth.monitoringStatus,
      detail: '',
    },
    {
      name: 'GitHub Integration',
      icon: Github,
      status: health.github.status === 'healthy' ? 'healthy' : 'degraded',
      metric: `${health.github.rateRemaining} remaining`,
      detail: 'API rate limit',
    },
    {
      name: 'Infrastructure',
      icon: Server,
      status: health.infrastructure.redis === 'healthy' && health.infrastructure.database === 'healthy'
        ? 'healthy' : 'degraded',
      metric: health.infrastructure.rateLimiter === 'redis' ? 'Primary' : 'Fallback',
      detail: `Redis: ${health.infrastructure.redis}`,
      href: '/health/infrastructure',
    },
  ];
}

export default function HealthPage() {
  const [health, setHealth] = useState<CombinedHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [lastChecked, setLastChecked] = useState<Date | null>(null);
  const counterRef = useRef<NodeJS.Timeout | null>(null);
  const [secondsAgo, setSecondsAgo] = useState(0);

  const fetchHealth = () => {
    setLoading(true);
    apiClient.getCombinedHealth()
      .then(data => { setHealth(data); setError(false); setLastChecked(new Date()); setSecondsAgo(0); })
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchHealth(); }, []);

  useEffect(() => {
    counterRef.current = setInterval(() => setSecondsAgo(s => s + 1), 1000);
    return () => { if (counterRef.current) clearInterval(counterRef.current); };
  }, [lastChecked]);

  const overallStatus = getOverallStatus(health);
  const cards = health ? buildCards(health) : [];

  if (loading && !health) {
    return (
      <PageTransition>
        <div className="space-y-8">
          <Skeleton className="h-24 rounded-xl" />
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-32 rounded-xl" />
            ))}
          </div>
        </div>
      </PageTransition>
    );
  }

  return (
    <PageTransition>
      <div className="space-y-8">
        {/* Status Banner */}
        <div className={cn('rounded-xl p-8 relative overflow-hidden', `bg-gradient-to-br ${STATUS_COLORS[overallStatus]}`)}>
          <div className="relative flex items-center justify-between">
            <div>
              <h1 className={cn('text-2xl font-bold bg-gradient-to-r bg-clip-text text-transparent', STATUS_TEXT_COLORS[overallStatus])}>
                {STATUS_LABELS[overallStatus]}
              </h1>
              <p className="text-xs text-content-tertiary mt-2">
                Last checked {secondsAgo}s ago
              </p>
            </div>
            <Button variant="ghost" size="sm" onClick={fetchHealth} disabled={loading}>
              <RefreshCw className={cn('w-4 h-4 mr-1.5', loading && 'animate-spin')} />
              Refresh
            </Button>
          </div>
          {overallStatus === 'healthy' && (
            <p className="text-xs text-content-tertiary mt-3">Nothing requires your attention</p>
          )}
        </div>

        {error && (
          <div className="rounded-xl border border-amber-500/20 bg-amber-500/[0.02] p-4">
            <p className="text-sm text-amber-400">Could not load health data. Some information may be outdated.</p>
          </div>
        )}

        {/* Reliability Score */}
        {health?.reliability && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-xl border border-edge bg-surface-secondary/30 p-5"
            aria-label={health.reliability.score !== null
              ? `7-day reliability: ${health.reliability.score} percent. ${health.reliability.totalCount} total executions`
              : '7-day reliability: no data yet'}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <ShieldCheck className="h-5 w-5 text-content-secondary" />
                <div>
                  <p className="text-sm font-medium text-content-primary">7-Day Reliability</p>
                  <p className="text-2xs text-content-tertiary">
                    {health.reliability.score === null
                      ? 'Run your first rule to start tracking'
                      : `${health.reliability.totalCount.toLocaleString()} executions`}
                  </p>
                </div>
              </div>
              <div className="text-right">
                <p className={cn("text-2xl font-bold font-mono", {
                  'text-emerald-400': health.reliability.score !== null && health.reliability.score >= 99.5,
                  'text-amber-400': health.reliability.score !== null && health.reliability.score >= 95 && health.reliability.score < 99.5,
                  'text-red-400': health.reliability.score !== null && health.reliability.score < 95,
                  'text-content-tertiary': health.reliability.score === null,
                })}>
                  {health.reliability.score === null ? '—' : `${health.reliability.score}%`}
                </p>
              </div>
            </div>
          </motion.div>
        )}

        {/* Service Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {cards.map((card, i) => {
            const content = (
              <>
                <div className="flex items-start justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <card.icon className="w-4 h-4 text-content-tertiary" />
                    <span className="text-sm font-medium text-content-primary">{card.name}</span>
                  </div>
                  <StatusIcon status={card.status} className="w-4 h-4" />
                </div>
                <p className="text-lg font-bold text-content-primary font-mono">{card.metric}</p>
                {card.detail && <p className="text-2xs text-content-tertiary mt-1">{card.detail}</p>}
                {card.href && <span className="text-2xs text-accent mt-2 inline-block">View details →</span>}
              </>
            );

            return (
              <motion.div
                key={card.name}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, delay: i * 0.05, ease: [0.25, 0.46, 0.45, 0.94] }}
                className={cn(
                  'rounded-xl border p-5 relative',
                  card.status === 'healthy' ? 'border-edge' : card.status === 'degraded' ? 'border-edge ring-1 ring-amber-500/20' : 'border-edge ring-1 ring-red-500/20',
                  card.href && 'hover:bg-surface-secondary/50 transition-colors',
                )}
              >
                {card.href ? (
                  <Link href={card.href} className="block">{content}</Link>
                ) : (
                  content
                )}
              </motion.div>
            );
          })}
        </div>

        {/* Processor Health */}
        {health?.processorHealth && (
          <div className="rounded-xl border border-edge p-5">
            <h2 className="text-sm font-medium text-content-primary mb-3">Notification Processors</h2>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {Object.entries(health.processorHealth).map(([name, h]) => (
                <div key={name} className="flex items-center gap-2">
                  <div className={cn('w-2 h-2 rounded-full', h.status === 'healthy' ? 'bg-emerald-400' : 'bg-amber-400')} />
                  <span className="text-xs text-content-secondary">{name}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </PageTransition>
  );
}
