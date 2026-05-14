'use client';

import { useState, useEffect } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { formatRelative } from '@/lib/format-time';
import { cn } from '@/lib/utils';
import { Tooltip } from '@/components/ui/tooltip';

type DeliveryEntry = Awaited<ReturnType<typeof apiClient.getDeliveryLog>>[number];

export function DeliveryLog() {
  const [expanded, setExpanded] = useState(false);
  const [entries, setEntries] = useState<DeliveryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [offset, setOffset] = useState(0);
  const PAGE_SIZE = 20;

  useEffect(() => {
    if (!expanded) return;
    setLoading(true);
    setError(false);
    apiClient.getDeliveryLog({ limit: PAGE_SIZE, offset })
      .then((data) => setEntries((prev) => offset === 0 ? data : [...prev, ...data]))
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, [expanded, offset]);

  return (
    <div className="mt-8 pt-6 border-t border-edge">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-2 text-xs font-medium text-content-primary hover:text-content-secondary transition-colors"
      >
        {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        Delivery History
      </button>

      {expanded && (
        <div className="mt-4 space-y-1">
          {loading && (
            <div className="space-y-1">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-12 rounded-lg bg-surface-secondary animate-pulse" />
              ))}
            </div>
          )}

          {!loading && error && (
            <div className="text-xs text-content-tertiary py-4 text-center">
              <p>Could not load delivery history.</p>
              <button
                onClick={() => { setError(false); setOffset(0); setEntries([]); }}
                className="text-accent hover:text-accent-muted mt-1 transition-colors"
              >
                Retry
              </button>
            </div>
          )}

          {!loading && !error && entries.length === 0 && (
            <p className="text-xs text-content-tertiary py-4 text-center">
              No notifications sent yet. Triggers fire when rules execute in live mode.
            </p>
          )}

          {!loading && !error && entries.length > 0 && (
            <>
              {entries.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center gap-3 px-3 py-2.5 rounded-lg border border-edge/30 bg-surface-secondary/30"
                >
                  {entry.status === 'sent' ? (
                    <span
                      className="w-2 h-2 rounded-full shrink-0 bg-success"
                      aria-label="Status: sent"
                    />
                  ) : (
                    <Tooltip content={
                      entry.status === 'partial'
                        ? 'Delivered to some recipients, but not all.'
                        : entry.errorMessage ?? 'Delivery failed'
                    }>
                      <span
                        className={cn(
                          'w-2 h-2 rounded-full shrink-0',
                          entry.status === 'partial' ? 'bg-warning' : 'bg-danger',
                        )}
                        aria-label={`Status: ${entry.status}`}
                      />
                    </Tooltip>
                  )}
                  <span className="text-sm text-content-primary truncate flex-1">
                    {entry.title}
                  </span>
                  <span className={cn(
                    'text-2xs shrink-0',
                    entry.status === 'sent' ? 'text-content-tertiary'
                      : entry.status === 'partial' ? 'text-warning'
                      : 'text-danger',
                  )}>
                    {entry.status}
                  </span>
                  {entry.status !== 'sent' && entry.errorMessage && (
                    <Tooltip content={entry.errorMessage}>
                      <span className={cn(
                        'text-2xs cursor-help',
                        entry.status === 'partial' ? 'text-warning' : 'text-danger',
                      )}>?</span>
                    </Tooltip>
                  )}
                  <span className="text-2xs text-content-tertiary shrink-0">
                    {formatRelative(entry.createdAt)}
                  </span>
                </div>
              ))}

              {entries.length % PAGE_SIZE === 0 && offset + PAGE_SIZE <= 80 && (
                <button
                  onClick={() => setOffset((o) => o + PAGE_SIZE)}
                  className="w-full py-2 text-xs text-accent hover:text-accent-muted transition-colors"
                >
                  Load more
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
