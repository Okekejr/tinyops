'use client';

import { useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Clock, Mail, Send, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatRelative } from '@/lib/format-time';
import { formatScheduledTime, formatNextDigest } from '@/lib/format-digest-time';
import { Skeleton } from '@/components/ui/skeleton';
import { InlineError } from '@/components/ui/inline-error';

interface DigestStatusData {
  lastSentAt: string | null;
  nextScheduledHour: number;
  hasDigestPreference: boolean;
  pendingItemCount: number;
  orgTimezone: string;
  history: Array<{ sentAt: string; itemCount: number | null }>;
}

interface DigestStatusCardProps {
  data: DigestStatusData | null;
  loading: boolean;
  error: boolean;
  retrying?: boolean;
  onRetry: () => void;
  onSendTest?: () => void;
  sendingTest?: boolean;
  testDigestCooldown?: boolean;
  compact?: boolean;
}

function getLocalEquivalent(hour: number, orgTimezone: string): string | null {
  const userTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (userTz === orgTimezone) return null;

  try {
    const ref = new Date();
    ref.setHours(hour, 0, 0, 0);

    const orgHourStr = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric', hour12: false, timeZone: orgTimezone,
    }).format(ref);
    const orgHourNum = parseInt(orgHourStr, 10) % 24;
    const diff = orgHourNum - hour;
    const adjusted = new Date(ref.getTime() - diff * 3600000);

    const localTime = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric', minute: '2-digit', hour12: true, timeZone: userTz,
    }).format(adjusted);

    const localTzLabel = userTz.split('/').pop()?.replace(/_/g, ' ') ?? userTz;

    const userHourStr = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric', hour12: false, timeZone: userTz,
    }).format(adjusted);
    const userHourNum = parseInt(userHourStr, 10) % 24;
    if (Math.abs(userHourNum - hour) <= 2) return null;

    return `${localTime} your time (${localTzLabel})`;
  } catch {
    return null;
  }
}

export function DigestStatusCard({
  data,
  loading,
  error,
  retrying,
  onRetry,
  onSendTest,
  sendingTest,
  testDigestCooldown,
  compact = false,
}: DigestStatusCardProps) {
  const prefersReducedMotion = useReducedMotion();
  const [historyOpen, setHistoryOpen] = useState(false);

  if (loading) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading digest status"
        className={cn('rounded-lg border border-edge/50 bg-surface-secondary/30 p-4', compact && 'p-3')}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Skeleton className="h-1.5 w-1.5 rounded-full" />
            <Skeleton className="h-4 w-32" />
          </div>
          <Skeleton className="h-3 w-20" />
        </div>
        <div className="mt-3 flex gap-8">
          <div>
            <Skeleton className="h-2.5 w-16 mb-1.5" />
            <Skeleton className="h-4 w-20" />
          </div>
          <div>
            <Skeleton className="h-2.5 w-20 mb-1.5" />
            <Skeleton className="h-4 w-28" />
          </div>
        </div>
        <Skeleton className="h-3 w-24 mt-3" />
      </div>
    );
  }

  if (error || (!loading && !data)) {
    return (
      <InlineError
        compact
        message="Digest status unavailable"
        onRetry={onRetry}
        retrying={retrying}
      />
    );
  }

  if (!data) return null;

  const isActive = data.hasDigestPreference && data.lastSentAt;
  const isScheduled = data.hasDigestPreference && !data.lastSentAt;
  const isNotConfigured = !data.hasDigestPreference;
  const canSendTest = onSendTest && data.pendingItemCount > 0 && !testDigestCooldown;

  if (isNotConfigured) {
    return (
      <div
        className={cn(
          'rounded-lg border border-dashed border-edge/50 bg-surface-secondary/30 p-4',
          compact && 'p-3',
        )}
        role="status"
        aria-label="No Daily digest configured. Set a category to Daily digest to enable."
      >
        <div className="flex items-center gap-2">
          <Mail className="h-3.5 w-3.5 text-content-tertiary" />
          <span className="text-sm text-content-secondary">No Daily digest configured</span>
        </div>
        <p className="text-xs text-content-tertiary mt-1.5">
          Set any category to &quot;Daily digest&quot; to receive a bundled morning summary instead of individual emails.
        </p>
      </div>
    );
  }

  if (isScheduled) {
    return (
      <div
        className={cn(
          'rounded-lg border border-edge/50 bg-surface-secondary/30 p-4',
          compact && 'p-3',
        )}
        role="status"
        aria-label={`Daily digest scheduled. Your first digest will arrive at ${formatScheduledTime(data.nextScheduledHour, data.orgTimezone)}.`}
      >
        <div className="flex items-center gap-2">
          <Clock className="h-3.5 w-3.5 text-content-tertiary" />
          <span className="text-sm font-medium text-content-primary">Daily digest scheduled</span>
        </div>
        <p className="text-xs text-content-tertiary mt-1.5">
          Your first digest will arrive at {formatScheduledTime(data.nextScheduledHour, data.orgTimezone)}.
        </p>
        {data.pendingItemCount > 0 ? (
          <p className="text-xs text-content-tertiary mt-1">
            {data.pendingItemCount} {data.pendingItemCount === 1 ? 'item' : 'items'} pending.
          </p>
        ) : (
          <p className="text-xs text-content-tertiary mt-1">
            No items have accumulated yet. Alerts will queue as they arrive.
          </p>
        )}
        {canSendTest && !compact && (
          <button
            onClick={onSendTest}
            disabled={sendingTest}
            className="mt-3 inline-flex items-center gap-1.5 text-2xs text-accent hover:text-accent/80 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 rounded"
          >
            <Send className="w-3 h-3" />
            {sendingTest ? 'Sending...' : 'Send a test digest now'}
          </button>
        )}
      </div>
    );
  }

  const localHint = getLocalEquivalent(data.nextScheduledHour, data.orgTimezone);

  return (
    <div
      className={cn(
        'rounded-lg border border-edge/50 bg-surface-secondary/30 p-4',
        compact && 'p-3',
      )}
      role="status"
      aria-live="polite"
      aria-label={`Daily digest active. Last delivered ${formatRelative(data.lastSentAt!)}. Next scheduled ${formatNextDigest(data.nextScheduledHour, data.orgTimezone, data.lastSentAt)}.`}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span
            className={cn(
              'h-1.5 w-1.5 rounded-full bg-emerald-500',
              !prefersReducedMotion && 'animate-[digest-pulse_2s_ease-in-out_infinite]',
            )}
          />
          <span className="text-sm font-medium text-content-primary">Daily digest active</span>
        </div>
        {data.pendingItemCount > 0 && (
          <span className="text-2xs text-accent font-medium">
            {data.pendingItemCount} {data.pendingItemCount === 1 ? 'item' : 'items'} pending
          </span>
        )}
      </div>

      {compact ? (
        <p className="text-2xs text-content-tertiary mt-1.5">
          Last: {formatRelative(data.lastSentAt!)} | Next: {formatNextDigest(data.nextScheduledHour, data.orgTimezone, data.lastSentAt)}
        </p>
      ) : (
        <>
          <div className="flex gap-8 mt-3 flex-wrap">
            <div>
              <span className="text-2xs text-content-tertiary uppercase tracking-wider block">Last delivered</span>
              <span className="text-sm font-medium text-content-primary">{formatRelative(data.lastSentAt!)}</span>
            </div>
            <div>
              <span className="text-2xs text-content-tertiary uppercase tracking-wider block">Next scheduled</span>
              <span className="text-sm font-medium text-content-primary">
                {formatNextDigest(data.nextScheduledHour, data.orgTimezone, data.lastSentAt)}
              </span>
              {localHint && (
                <span className="text-2xs text-content-tertiary block mt-0.5">{localHint}</span>
              )}
            </div>
          </div>

          {data.history.length > 0 && (
            <div className="mt-3">
              <button
                onClick={() => setHistoryOpen(!historyOpen)}
                aria-expanded={historyOpen}
                aria-controls="digest-delivery-history"
                className="flex items-center gap-1 text-2xs text-content-tertiary hover:text-content-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 rounded"
              >
                <ChevronDown className={cn('w-3 h-3 transition-transform', historyOpen && 'rotate-180')} />
                Recent deliveries
              </button>
              <AnimatePresence>
                {historyOpen && (
                  <motion.div
                    id="digest-delivery-history"
                    initial={prefersReducedMotion ? false : { height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={prefersReducedMotion ? undefined : { height: 0, opacity: 0 }}
                    transition={{ duration: prefersReducedMotion ? 0 : 0.15 }}
                    className="overflow-hidden"
                  >
                    <div className="mt-2 space-y-1">
                      {data.history.map((entry, index) => (
                        <div
                          key={`${entry.sentAt}-${index}`}
                          className="flex items-center justify-between text-2xs text-content-tertiary"
                        >
                          <span>{new Date(entry.sentAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
                          <span>
                            {entry.itemCount != null
                              ? entry.itemCount > 0
                                ? `${entry.itemCount} ${entry.itemCount === 1 ? 'item' : 'items'}`
                                : 'Empty'
                              : 'Sent'}
                          </span>
                        </div>
                      ))}
                    </div>
                    <p className="text-2xs text-content-tertiary/60 mt-1.5">
                      Digests are only sent on days with pending items.
                    </p>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {canSendTest && (
            <button
              onClick={onSendTest}
              disabled={sendingTest}
              className="mt-3 inline-flex items-center gap-1.5 text-2xs text-accent hover:text-accent/80 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 rounded"
            >
              <Send className="w-3 h-3" />
              {sendingTest ? 'Sending...' : 'Send a test digest now'}
            </button>
          )}
          {testDigestCooldown && (
            <p className="mt-3 text-2xs text-content-tertiary">
              Test digest sent. You can send another in a moment.
            </p>
          )}
        </>
      )}
    </div>
  );
}
