'use client';

import { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle, XCircle, Clock, MinusCircle, Copy, ChevronDown, Loader2, AlertTriangle } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { Badge } from '@/components/ui/badge';
import { CopyButton } from '@/components/ui/copy-button';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { WebhookDelivery } from '@tinyops/shared';

const statusConfig: Record<string, { icon: typeof CheckCircle; badge: 'success' | 'danger' | 'warning' | 'default'; label: string; helpText?: string }> = {
  accepted: { icon: CheckCircle, badge: 'success', label: 'Accepted' },
  rejected: { icon: XCircle, badge: 'danger', label: 'Rejected' },
  failed: { icon: XCircle, badge: 'danger', label: 'Failed', helpText: 'The webhook delivery failed. Check the target endpoint is reachable and returning 2xx responses.' },
  pending: { icon: Clock, badge: 'warning', label: 'Pending', helpText: 'This delivery is queued and will be sent shortly.' },
  rate_limited: { icon: Clock, badge: 'warning', label: 'Rate Limited', helpText: 'This rule is receiving too many webhooks. Consider reducing webhook frequency.' },
  throttled_degraded: { icon: AlertTriangle, badge: 'warning', label: 'Throttled (System)', helpText: 'This delivery was temporarily slowed due to a brief system update. Your webhook was still received. No action needed — this resolves automatically.' },
  disabled: { icon: MinusCircle, badge: 'default', label: 'Disabled', helpText: 'Enable this rule to start processing webhooks.' },
  duplicate: { icon: Copy, badge: 'default', label: 'Duplicate', helpText: 'This webhook was already processed. Your service may be retrying — TinyOps handled it correctly.' },
};

const rejectedHelpText: Record<number, string> = {
  401: 'Verify the X-Webhook-Secret header value matches the secret shown above.',
  413: 'Reduce payload size to under 256KB, or contact support to increase the limit.',
  415: 'Send webhooks with Content-Type: application/json or application/x-www-form-urlencoded.',
};

function formatTime(dateStr: string): string {
  return new Date(dateStr).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

interface WebhookDeliveryLogProps {
  ruleId: string;
}

export function WebhookDeliveryLog({ ruleId }: WebhookDeliveryLogProps) {
  const [deliveries, setDeliveries] = useState<WebhookDelivery[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const PAGE_SIZE = 20;

  const fetchDeliveries = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiClient.getRuleDeliveries(ruleId, PAGE_SIZE, 0);
      setDeliveries(data);
      setHasMore(data.length >= PAGE_SIZE);
    } catch {
      setDeliveries([]);
    } finally {
      setLoading(false);
    }
  }, [ruleId]);

  useEffect(() => { fetchDeliveries(); }, [fetchDeliveries]);

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const data = await apiClient.getRuleDeliveries(ruleId, PAGE_SIZE, deliveries.length);
      setDeliveries((prev) => [...prev, ...data]);
      setHasMore(data.length >= PAGE_SIZE);
    } catch { /* keep existing */ }
    setLoadingMore(false);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-5 w-5 animate-spin text-content-tertiary" />
      </div>
    );
  }

  if (deliveries.length === 0) {
    return (
      <div className="text-center py-12">
        <p className="text-sm text-content-tertiary">No webhook deliveries yet.</p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <h4 className="text-xs font-medium text-content-secondary uppercase tracking-wider mb-3">Recent Deliveries</h4>
      <div className="rounded-xl border border-edge overflow-hidden">
        {deliveries.map((delivery, i) => {
          const config = statusConfig[delivery.status] ?? statusConfig.rejected;
          const StatusIcon = config.icon;
          const isExpanded = expandedId === delivery.id;

          let helpText = config.helpText;
          if (delivery.status === 'rejected' && delivery.statusCode) {
            helpText = rejectedHelpText[delivery.statusCode] ?? delivery.rejectReason ?? undefined;
          }

          return (
            <div key={delivery.id} className={cn('border-b border-edge last:border-0', isExpanded && 'bg-surface-secondary/30')}>
              <button
                onClick={() => setExpandedId(isExpanded ? null : delivery.id)}
                className="w-full grid grid-cols-[24px_1fr_100px_80px_24px] gap-x-3 items-center px-4 py-3 text-left hover:bg-surface-secondary/50 transition-colors"
              >
                <StatusIcon className={cn('h-4 w-4', `text-${config.badge === 'success' ? 'success' : config.badge === 'danger' ? 'danger' : config.badge === 'warning' ? 'warning' : 'content-tertiary'}`)} />
                <div className="flex items-center gap-2 min-w-0">
                  <Badge variant={config.badge}>{delivery.statusCode}</Badge>
                  <span className="text-xs text-content-secondary truncate">
                    {config.label}{delivery.rejectReason && delivery.status === 'rejected' ? ` — ${delivery.rejectReason}` : ''}
                  </span>
                </div>
                <span className="text-2xs text-content-tertiary text-right">{formatTime(delivery.receivedAt)}</span>
                <span className="text-2xs text-content-tertiary font-mono text-right">{delivery.sourceIp?.split('.').slice(0, 2).join('.') ?? '—'}.*</span>
                <motion.div animate={{ rotate: isExpanded ? 180 : 0 }} transition={{ duration: 0.2 }}>
                  <ChevronDown className="h-3.5 w-3.5 text-content-tertiary" />
                </motion.div>
              </button>

              <AnimatePresence>
                {isExpanded && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2 }}
                    className="overflow-hidden"
                  >
                    <div className="px-4 pb-4 space-y-3">
                      {helpText && (
                        <div className="rounded-lg bg-surface-secondary border border-edge px-3 py-2">
                          <p className="text-xs text-content-secondary">{helpText}</p>
                        </div>
                      )}

                      {delivery.requestHeaders && (
                        <div className="space-y-1">
                          <p className="text-2xs font-medium text-content-tertiary uppercase tracking-wider">Headers</p>
                          <pre className="rounded-lg bg-surface-primary border border-edge px-3 py-2 text-2xs font-mono text-content-secondary overflow-x-auto max-h-32">
                            {Object.entries(delivery.requestHeaders as Record<string, string>).map(([k, v]) => `${k}: ${v}`).join('\n')}
                          </pre>
                        </div>
                      )}

                      {delivery.requestBody != null && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <p className="text-2xs font-medium text-content-tertiary uppercase tracking-wider">Body</p>
                            <CopyButton
                              value={JSON.stringify(delivery.requestBody, null, 2)}
                              label="Copy payload"
                              variant="ghost"
                              size="sm"
                            />
                          </div>
                          <pre className="rounded-lg bg-surface-primary border border-edge px-3 py-2 text-2xs font-mono text-content-secondary overflow-x-auto max-h-48">
                            {String(JSON.stringify(delivery.requestBody, null, 2))}
                          </pre>
                        </div>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>

      {hasMore && (
        <div className="flex justify-center pt-2">
          <Button variant="ghost" size="sm" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Show more'}
          </Button>
        </div>
      )}
      {!hasMore && deliveries.length > 0 && (
        <p className="text-center text-2xs text-content-tertiary pt-2">No more deliveries</p>
      )}
    </div>
  );
}
