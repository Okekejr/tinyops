'use client';

import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDown, ChevronRight, ArrowUp, ArrowDown, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api-client';
import type { PolicyWebhookDelivery, PolicyWebhookDeliveryStats } from '@tinyops/shared';

const STATUS_COLORS: Record<number, string> = {
  200: 'bg-success',
  401: 'bg-danger',
  403: 'bg-danger',
  413: 'bg-warning',
  415: 'bg-warning',
  429: 'bg-warning',
  500: 'bg-danger',
};

const REJECT_HELP: Record<string, string> = {
  signature_invalid: 'Signature verification failed. Verify the webhook secret in GitHub matches the one shown in TinyOps settings.',
  signature_missing: 'No signature header was included. Ensure you entered the webhook secret when configuring the webhook in GitHub.',
  rate_limited: 'Too many requests. GitHub will automatically retry this delivery.',
  payload_too_large: 'The webhook payload exceeded the 256KB limit.',
  decryption_error: 'Internal configuration error. Contact your TinyOps administrator.',
};

function relativeTime(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function KpiCard({ label, value, trend }: { label: string; value: string | number; trend?: number }) {
  return (
    <div className="rounded-xl border border-edge bg-surface-secondary/30 p-4">
      <p className="text-2xs font-medium text-content-tertiary uppercase tracking-wider mb-1">{label}</p>
      <div className="flex items-baseline gap-2">
        <span className="text-xl font-semibold text-content-primary">{value}</span>
        {trend !== undefined && trend !== 0 && (
          <span className={cn('flex items-center gap-0.5 text-2xs font-medium', trend > 0 ? 'text-success' : 'text-danger')}>
            {trend > 0 ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}
            {Math.abs(trend)}%
          </span>
        )}
      </div>
      <p className="text-2xs text-content-tertiary mt-0.5">vs last week</p>
    </div>
  );
}

export function PolicyWebhookActivity() {
  const [stats, setStats] = useState<PolicyWebhookDeliveryStats | null>(null);
  const [deliveries, setDeliveries] = useState<PolicyWebhookDelivery[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [offset, setOffset] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [hasNew, setHasNew] = useState(false);
  const latestRef = useRef<string | null>(null);

  useEffect(() => {
    Promise.all([
      apiClient.getPolicyWebhookDeliveryStats(),
      apiClient.getPolicyWebhookDeliveries(20, 0),
    ])
      .then(([s, d]) => {
        setStats(s);
        setDeliveries(d.data);
        setTotal(d.total);
        if (d.data[0]) latestRef.current = d.data[0].receivedAt;
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const interval = setInterval(async () => {
      try {
        const res = await apiClient.getPolicyWebhookLastDelivery();
        if (res.receivedAt && latestRef.current && res.receivedAt > latestRef.current) {
          setHasNew(true);
        }
      } catch {}
    }, 10_000);
    return () => clearInterval(interval);
  }, []);

  const refresh = async () => {
    const d = await apiClient.getPolicyWebhookDeliveries(20, 0);
    setDeliveries(d.data);
    setTotal(d.total);
    setOffset(0);
    setHasNew(false);
    if (d.data[0]) latestRef.current = d.data[0].receivedAt;
  };

  const loadMore = async () => {
    const newOffset = offset + 20;
    const d = await apiClient.getPolicyWebhookDeliveries(20, newOffset);
    setDeliveries((prev) => [...prev, ...d.data]);
    setOffset(newOffset);
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-16" />)}
        </div>
        {[1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="flex items-center gap-4 p-4">
            <Skeleton className="h-4 w-8" />
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-4 w-24 ml-auto" />
          </div>
        ))}
      </div>
    );
  }

  const filtered = statusFilter === 'all'
    ? deliveries
    : deliveries.filter((d) => d.status === statusFilter);

  const isEmpty = total === 0;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard label="Deliveries" value={stats?.total ?? 0} />
        <KpiCard
          label="Success Rate"
          value={stats && stats.total > 0 ? `${Math.round((stats.successful / stats.total) * 100)}%` : '0%'}
        />
        <KpiCard label="Failed" value={stats?.failed ?? 0} />
        <KpiCard label="Avg Time" value={stats?.avgResponseMs ? `${stats.avgResponseMs}ms` : '-'} />
      </div>

      {isEmpty ? (
        <div className="rounded-xl border border-dashed border-edge bg-surface-secondary/30 p-10 text-center">
          <p className="text-sm text-content-primary mb-1">No deliveries yet.</p>
          <p className="text-xs text-content-tertiary">
            When GitHub sends webhook events for your pull requests, they will appear here.
            Ping events from the setup wizard are also logged here.
          </p>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-3">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8 px-2 rounded-lg bg-surface-secondary border border-edge text-xs text-content-secondary focus:outline-none focus:ring-2 focus:ring-accent/30"
            >
              <option value="all">All</option>
              <option value="accepted">Accepted</option>
              <option value="rejected">Rejected</option>
              <option value="rate_limited">Rate Limited</option>
              <option value="duplicate">Duplicate</option>
            </select>
          </div>

          {hasNew && (
            <button
              onClick={refresh}
              className="flex items-center gap-1.5 text-xs text-accent hover:underline"
            >
              <RefreshCw className="h-3 w-3" />
              New deliveries available
            </button>
          )}

          <div className="rounded-xl border border-edge overflow-hidden">
            {filtered.map((d) => (
              <div key={d.id} className="border-b border-edge/50 last:border-0">
                <button
                  onClick={() => setExpandedId(expandedId === d.id ? null : d.id)}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-xs hover:bg-surface-secondary/30 transition-colors text-left"
                >
                  <span className={cn('h-2 w-2 rounded-full shrink-0', STATUS_COLORS[d.statusCode] ?? 'bg-content-tertiary')} />
                  <span className="text-content-secondary font-mono w-8">{d.statusCode}</span>
                  <span className="text-content-primary truncate">{d.event}{d.action ? `.${d.action}` : ''}</span>
                  {d.repo && <span className="text-content-tertiary truncate hidden md:inline">{d.repo}</span>}
                  {d.prNumber && <span className="text-content-tertiary hidden md:inline">#{d.prNumber}</span>}
                  <span className="text-content-tertiary ml-auto shrink-0">{relativeTime(d.receivedAt)}</span>
                  {expandedId === d.id ? <ChevronDown className="h-3.5 w-3.5 text-content-tertiary shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 text-content-tertiary shrink-0" />}
                </button>
                <AnimatePresence>
                  {expandedId === d.id && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.2 }}
                      className="overflow-hidden"
                    >
                      <div className="px-4 pb-3 pt-1 space-y-2 text-xs border-t border-edge/30">
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <span className="text-content-tertiary">Signature: </span>
                            <span className="text-content-secondary">{d.signatureValid ?? 'n/a'}</span>
                          </div>
                          <div>
                            <span className="text-content-tertiary">Delivery ID: </span>
                            <span className="text-content-secondary font-mono">{d.deliveryId?.slice(0, 12) ?? 'n/a'}</span>
                          </div>
                          {d.sourceIp && (
                            <div>
                              <span className="text-content-tertiary">Source: </span>
                              <span className="text-content-secondary">{d.sourceIp.split('.').slice(0, 2).join('.')}.*.*</span>
                            </div>
                          )}
                        </div>
                        {d.rejectReason && REJECT_HELP[d.rejectReason] && (
                          <div className="rounded-lg bg-warning/5 border border-warning/20 p-2.5">
                            <p className="text-xs text-content-secondary">{REJECT_HELP[d.rejectReason]}</p>
                          </div>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            ))}
          </div>

          {deliveries.length < total && (
            <div className="text-center">
              <Button variant="ghost" size="sm" onClick={loadMore}>
                Show more
              </Button>
            </div>
          )}

          <p className="text-2xs text-content-tertiary text-center">
            Delivery history is retained for 30 days.
          </p>
        </>
      )}
    </div>
  );
}
