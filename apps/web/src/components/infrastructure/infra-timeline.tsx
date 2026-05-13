'use client';

import type { InfraEvent } from '@tinyops/shared';

interface InfraTimelineProps {
  events: InfraEvent[];
}

function getBucketColor(events: InfraEvent[]): string {
  if (events.some(e => e.severity === 'danger')) return '#ef4444';
  if (events.some(e => e.severity === 'warning')) return '#f59e0b';
  if (events.some(e => e.type === 'eviction')) return '#3b82f6';
  if (events.length > 0) return '#10b981';
  return 'var(--surface-tertiary)';
}

function getDotColor(severity: InfraEvent['severity']): string {
  if (severity === 'danger') return 'bg-red-500';
  if (severity === 'warning') return 'bg-amber-500';
  return 'bg-emerald-500';
}

function formatTimestamp(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function bucketizeEvents(events: InfraEvent[]): InfraEvent[][] {
  const now = Date.now();
  const buckets: InfraEvent[][] = Array.from({ length: 24 }, () => []);

  for (const event of events) {
    const age = now - new Date(event.timestamp).getTime();
    const hoursAgo = Math.floor(age / 3_600_000);
    if (hoursAgo >= 0 && hoursAgo < 24) {
      buckets[23 - hoursAgo].push(event);
    }
  }

  return buckets;
}

export function InfraTimeline({ events }: InfraTimelineProps) {
  const buckets = bucketizeEvents(events);

  if (events.length === 0) {
    return (
      <div className="rounded-lg border border-edge/50 bg-surface-secondary/30 p-6 text-center">
        <p className="text-sm text-content-secondary">No infrastructure events recorded yet.</p>
        <p className="mt-1 text-2xs text-content-tertiary">
          Events appear here when systems transition between modes.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-edge/50 bg-surface-secondary/30 p-3">
        <div className="flex items-center justify-between text-2xs text-content-quaternary mb-1.5">
          <span>24h ago</span>
          <span>Now</span>
        </div>
        <svg
          width="100%"
          height="20"
          viewBox="0 0 240 20"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {buckets.map((bucket, i) => (
            <rect
              key={i}
              x={i * 10}
              y={4}
              width={8}
              height={12}
              rx={2}
              fill={getBucketColor(bucket)}
              opacity={bucket.length > 0 ? 1 : 0.3}
            >
              <title>
                {bucket.length > 0
                  ? `${bucket.length} event${bucket.length > 1 ? 's' : ''}`
                  : 'No events'}
              </title>
            </rect>
          ))}
        </svg>
      </div>

      <div className="max-h-[300px] overflow-y-auto rounded-lg border border-edge/50 bg-surface-primary">
        {[...events].reverse().map((event, i) => (
          <div
            key={`${event.timestamp}-${i}`}
            className="flex items-start gap-2 border-b border-edge/30 px-3 py-2 last:border-b-0"
          >
            <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${getDotColor(event.severity)}`} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="font-mono text-2xs text-content-quaternary">
                  {formatTimestamp(event.timestamp)}
                </span>
                <span className="rounded bg-surface-secondary px-1 py-0.5 text-2xs text-content-tertiary">
                  {event.component}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-content-secondary">{event.detail}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
