'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Monitor, Smartphone, Globe } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';

interface Session {
  id: string;
  deviceName: string | null;
  browser: string | null;
  os: string | null;
  ip: string | null;
  lastActiveAt: string;
  createdAt: string;
  isCurrent: boolean;
}

interface SessionsListProps {
  onSessionCountChange?: (count: number) => void;
}

function maskIp(ip: string | null): string {
  if (!ip) return '';
  const parts = ip.split('.');
  if (parts.length === 4) return `${parts[0]}.${parts[1]}.${parts[2]}.•••`;
  return ip.replace(/:[\da-f]+$/i, ':•••');
}

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return `${Math.floor(days / 7)}w ago`;
}

function getTimeGroup(dateStr: string): 'today' | 'week' | 'older' {
  const diff = Date.now() - new Date(dateStr).getTime();
  const hours = diff / 3_600_000;
  if (hours < 24) return 'today';
  if (hours < 168) return 'week';
  return 'older';
}

function DeviceIcon({ os }: { os: string | null }) {
  if (os?.toLowerCase().includes('android') || os?.toLowerCase().includes('ios')) {
    return <Smartphone className="h-4 w-4 text-content-tertiary" />;
  }
  if (os) return <Monitor className="h-4 w-4 text-content-tertiary" />;
  return <Globe className="h-4 w-4 text-content-tertiary" />;
}

export function SessionsList({ onSessionCountChange }: SessionsListProps) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const rowRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const fetchSessions = useCallback(async () => {
    try {
      const result = await apiClient.listSessions();
      setSessions(result);
      onSessionCountChange?.(result.length);
    } catch {
      setError('Unable to load sessions.');
    } finally {
      setLoading(false);
    }
  }, [onSessionCountChange]);

  useEffect(() => {
    fetchSessions();
  }, [fetchSessions]);

  useEffect(() => {
    return () => {
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
    };
  }, []);

  const handleRevokeClick = (sessionId: string) => {
    if (confirmId === sessionId) {
      revokeSession(sessionId);
      return;
    }
    setConfirmId(sessionId);
    if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
    confirmTimerRef.current = setTimeout(() => setConfirmId(null), 3000);
  };

  const revokeSession = async (sessionId: string) => {
    setRevokingId(sessionId);
    setConfirmId(null);
    try {
      await apiClient.revokeSession(sessionId);
      setSessions(prev => {
        const next = prev.filter(s => s.id !== sessionId);
        onSessionCountChange?.(next.length);
        return next;
      });
      toast.success('Session revoked. That device will need to sign in again.');

      const remaining = sessions.filter(s => s.id !== sessionId && !s.isCurrent);
      const nextSession = remaining[0];
      if (nextSession) {
        rowRefs.current.get(nextSession.id)?.focus();
      }
    } catch {
      setError('Unable to revoke session. Please try again.');
      setTimeout(() => setError(null), 4000);
    } finally {
      setRevokingId(null);
    }
  };

  if (loading) {
    return (
      <div className="space-y-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="flex items-center gap-4 p-4 rounded-lg bg-surface-secondary/30">
            <Skeleton className="h-4 w-4" variant="circular" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-3 w-32" />
            </div>
            <Skeleton className="h-7 w-16" />
          </div>
        ))}
      </div>
    );
  }

  const otherSessions = sessions.filter(s => !s.isCurrent);
  const currentSession = sessions.find(s => s.isCurrent);
  const showGroups = otherSessions.length >= 5;

  const groupedSessions = showGroups
    ? {
        today: otherSessions.filter(s => getTimeGroup(s.lastActiveAt) === 'today'),
        week: otherSessions.filter(s => getTimeGroup(s.lastActiveAt) === 'week'),
        older: otherSessions.filter(s => getTimeGroup(s.lastActiveAt) === 'older'),
      }
    : null;

  const renderSessionRow = (session: Session) => (
    <motion.div
      key={session.id}
      layout
      initial={{ opacity: 1 }}
      exit={{ opacity: 0, height: 0, marginBottom: 0 }}
      transition={{ duration: 0.2 }}
      className="flex items-center gap-3 p-3 sm:p-4 rounded-lg bg-surface-secondary/30 hover:bg-surface-secondary/50 transition-colors duration-150 focus-within:ring-2 focus-within:ring-accent/30 focus-within:rounded-lg"
    >
      <DeviceIcon os={session.os} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-content-primary truncate">
            {session.deviceName ?? 'Unknown device'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
          {session.browser && session.os && (
            <span className="text-xs text-content-tertiary">{session.browser}/{session.os}</span>
          )}
          {session.ip && (
            <span className="text-xs text-content-tertiary">{maskIp(session.ip)}</span>
          )}
          <span className="text-xs text-content-tertiary">Signed in {timeAgo(session.createdAt)}</span>
          <span className="text-xs text-content-tertiary">· Active {timeAgo(session.lastActiveAt)}</span>
        </div>
      </div>
      <button
        ref={el => { if (el) rowRefs.current.set(session.id, el); }}
        onClick={() => handleRevokeClick(session.id)}
        disabled={revokingId === session.id}
        className="h-7 px-2.5 text-xs font-medium rounded-md transition-all duration-150 min-w-[60px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 disabled:opacity-40"
        style={{
          color: confirmId === session.id ? 'var(--status-danger)' : 'var(--text-secondary)',
          backgroundColor: confirmId === session.id ? 'var(--status-danger-subtle)' : 'transparent',
          border: `1px solid ${confirmId === session.id ? 'var(--status-danger-muted)' : 'var(--line-subtle)'}`,
        }}
      >
        {revokingId === session.id ? '...' : confirmId === session.id ? 'Confirm?' : 'Revoke'}
      </button>
    </motion.div>
  );

  return (
    <div className="space-y-4" aria-live="polite">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold text-content-primary">Active Sessions</h3>
          <Badge variant="default" size="sm">{sessions.length}</Badge>
        </div>
      </div>

      <p className="text-xs text-content-tertiary">
        A session represents a device or browser where you&apos;re currently signed in. Revoking a session will require that device to sign in again.
      </p>

      {error && (
        <motion.div
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center justify-between text-xs text-status-danger bg-status-danger-subtle rounded-md px-3 py-2"
        >
          <span>{error}</span>
          <button onClick={fetchSessions} className="text-xs font-medium underline hover:no-underline ml-2">
            Retry
          </button>
        </motion.div>
      )}

      <div className="space-y-2">
        {currentSession && (
          <div className="flex items-center gap-3 p-3 sm:p-4 rounded-lg bg-surface-secondary/30 border border-accent/20">
            <DeviceIcon os={currentSession.os} />
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-content-primary truncate">
                  {currentSession.deviceName ?? 'Unknown device'}
                </span>
                <span className="inline-flex items-center gap-1 text-2xs text-accent">
                  <span className="h-1.5 w-1.5 rounded-full bg-accent" />
                  This device
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                {currentSession.browser && currentSession.os && (
                  <span className="text-xs text-content-tertiary">{currentSession.browser}/{currentSession.os}</span>
                )}
                <span className="text-xs text-content-tertiary">Active {timeAgo(currentSession.lastActiveAt)}</span>
              </div>
            </div>
          </div>
        )}

        {otherSessions.length === 0 ? (
          <p className="text-xs text-content-tertiary py-3">Only your current session is active.</p>
        ) : (
          <AnimatePresence mode="popLayout">
            {showGroups && groupedSessions ? (
              <>
                {groupedSessions.today.length > 0 && (
                  <div key="group-today" className="space-y-2">
                    <span className="text-2xs text-content-tertiary uppercase tracking-wide pl-1">Today</span>
                    {groupedSessions.today.map(renderSessionRow)}
                  </div>
                )}
                {groupedSessions.week.length > 0 && (
                  <div key="group-week" className="space-y-2 mt-3">
                    <span className="text-2xs text-content-tertiary uppercase tracking-wide pl-1">This week</span>
                    {groupedSessions.week.map(renderSessionRow)}
                  </div>
                )}
                {groupedSessions.older.length > 0 && (
                  <div key="group-older" className="space-y-2 mt-3">
                    <span className="text-2xs text-content-tertiary uppercase tracking-wide pl-1">Older</span>
                    {groupedSessions.older.map(renderSessionRow)}
                  </div>
                )}
              </>
            ) : (
              otherSessions.map(renderSessionRow)
            )}
          </AnimatePresence>
        )}
      </div>
    </div>
  );
}
