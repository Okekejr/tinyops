'use client';

import { useState, useMemo, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { motion, useReducedMotion } from 'framer-motion';
import { Timer, Unplug, Ban } from 'lucide-react';
import { StatusPulse } from '@/components/ui/status-pulse';
import type { Notification } from '@/hooks/use-notifications';

const MUTE_KEY = 'tinyops:failures-muted';

interface ActiveFailuresCardProps {
  notifications: Notification[];
}

interface FailureBreakdown {
  timeouts: number;
  rateLimited: number;
  connectionErrors: number;
}

function classifyFailure(notification: Notification): keyof FailureBreakdown {
  const text = `${notification.title} ${notification.body}`.toLowerCase();
  if (text.includes('rate limit') || text.includes('403') || text.includes('throttl')) {
    return 'rateLimited';
  }
  if (text.includes('not responding') || text.includes('connection') || text.includes('unreachable')) {
    return 'connectionErrors';
  }
  return 'timeouts';
}

function AnimatedCount({ value }: { value: number }) {
  const reducedMotion = useReducedMotion();

  if (reducedMotion) {
    return <span className="text-lg font-semibold text-content-primary">{value}</span>;
  }

  return (
    <motion.span
      key={value}
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 400, damping: 25 }}
      className="text-lg font-semibold text-content-primary"
      aria-live="polite"
    >
      {value}
    </motion.span>
  );
}

function isMuted(): boolean {
  if (typeof window === 'undefined') return false;
  const raw = localStorage.getItem(MUTE_KEY);
  if (!raw) return false;
  try {
    const { until } = JSON.parse(raw) as { until: number };
    if (Date.now() < until) return true;
    localStorage.removeItem(MUTE_KEY);
    return false;
  } catch {
    localStorage.removeItem(MUTE_KEY);
    return false;
  }
}

function setMuteUntil(duration: 'hour' | 'tomorrow' | 'resolved') {
  const until = duration === 'hour'
    ? Date.now() + 3600000
    : duration === 'tomorrow'
      ? new Date(new Date().setHours(24, 0, 0, 0)).getTime()
      : Date.now() + 7 * 86400000;
  localStorage.setItem(MUTE_KEY, JSON.stringify({ until }));
}

export function ActiveFailuresCard({ notifications }: ActiveFailuresCardProps) {
  const [muted, setMuted] = useState(() => isMuted());
  const [showMuteMenu, setShowMuteMenu] = useState(false);
  const router = useRouter();

  useEffect(() => {
    setMuted(isMuted());
  }, []);

  const dangerAlerts = useMemo(
    () => notifications.filter((n) => n.category === 'rule_alerts' && n.severity === 'danger' && !n.readAt),
    [notifications],
  );

  const breakdown = useMemo(() => {
    const result: FailureBreakdown = { timeouts: 0, rateLimited: 0, connectionErrors: 0 };
    for (const n of dangerAlerts) {
      result[classifyFailure(n)]++;
    }
    return result;
  }, [dangerAlerts]);

  if (dangerAlerts.length === 0 || muted) return null;

  const totalFailures = dangerAlerts.length;

  return (
    <div className="border border-danger/20 bg-danger/[0.03] rounded-xl p-4 mb-4">
      <div className="flex items-start gap-3">
        <StatusPulse status="critical" size="sm" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-medium text-content-primary">
              {totalFailures} active failure{totalFailures !== 1 ? 's' : ''}
            </h3>
            <div className="relative">
              <button
                onClick={() => setShowMuteMenu((v) => !v)}
                className="text-2xs text-content-tertiary hover:text-content-secondary transition-colors"
                aria-label="Mute options"
              >
                Mute
              </button>
              {showMuteMenu && (
                <div className="absolute right-0 top-full mt-1 w-40 rounded-lg border border-edge bg-surface-secondary shadow-lg z-10 py-1">
                  <button
                    onClick={() => { setMuteUntil('hour'); setMuted(true); setShowMuteMenu(false); }}
                    className="w-full text-left px-3 py-1.5 text-2xs text-content-secondary hover:bg-surface-tertiary transition-colors"
                  >
                    Mute 1 hour
                  </button>
                  <button
                    onClick={() => { setMuteUntil('resolved'); setMuted(true); setShowMuteMenu(false); }}
                    className="w-full text-left px-3 py-1.5 text-2xs text-content-secondary hover:bg-surface-tertiary transition-colors"
                  >
                    Mute until resolved
                  </button>
                  <button
                    onClick={() => { setMuteUntil('tomorrow'); setMuted(true); setShowMuteMenu(false); }}
                    className="w-full text-left px-3 py-1.5 text-2xs text-content-secondary hover:bg-surface-tertiary transition-colors"
                  >
                    Mute until tomorrow
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 mt-3">
            {breakdown.timeouts > 0 && (
              <div className="flex items-center gap-2 rounded-lg bg-surface-tertiary/50 px-3 py-2">
                <Timer className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                <div>
                  <AnimatedCount value={breakdown.timeouts} />
                  <p className="text-2xs text-content-tertiary">Timeouts</p>
                </div>
              </div>
            )}
            {breakdown.rateLimited > 0 && (
              <div className="flex items-center gap-2 rounded-lg bg-surface-tertiary/50 px-3 py-2">
                <Ban className="h-3.5 w-3.5 text-orange-400 shrink-0" />
                <div>
                  <AnimatedCount value={breakdown.rateLimited} />
                  <p className="text-2xs text-content-tertiary">Rate Limited</p>
                </div>
              </div>
            )}
            {breakdown.connectionErrors > 0 && (
              <div className="flex items-center gap-2 rounded-lg bg-surface-tertiary/50 px-3 py-2">
                <Unplug className="h-3.5 w-3.5 text-red-400 shrink-0" />
                <div>
                  <AnimatedCount value={breakdown.connectionErrors} />
                  <p className="text-2xs text-content-tertiary">Connection</p>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 mt-3">
            <button
              onClick={() => router.push('/notifications?category=rule_alerts&severity=danger')}
              className="text-2xs text-accent hover:text-accent/80 transition-colors"
            >
              View all failures
            </button>
            {breakdown.timeouts > 0 && (
              <button
                onClick={() => router.push('/rules?status=timed_out')}
                className="text-2xs text-accent hover:text-accent/80 transition-colors"
              >
                View timed-out rules →
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
