'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Monitor, Smartphone, Globe, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { apiClient, ApiError } from '@/lib/api-client';

interface Session {
  id: string;
  deviceName: string | null;
  browser: string | null;
  os: string | null;
  ip: string | null;
  lastActiveAt: string;
  createdAt: string;
}

interface AdminSessionManagementProps {
  userId: string;
  userName: string;
  open: boolean;
  onClose: () => void;
}

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function DeviceIcon({ os }: { os: string | null }) {
  if (os?.toLowerCase().includes('android') || os?.toLowerCase().includes('ios')) {
    return <Smartphone className="h-4 w-4 text-content-tertiary" />;
  }
  if (os) return <Monitor className="h-4 w-4 text-content-tertiary" />;
  return <Globe className="h-4 w-4 text-content-tertiary" />;
}

export function AdminSessionManagement({ userId, userName, open, onClose }: AdminSessionManagementProps) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [invalidating, setInvalidating] = useState(false);
  const [invalidateConfirm, setInvalidateConfirm] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const errorTimeoutRef = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    return () => { if (errorTimeoutRef.current) clearTimeout(errorTimeoutRef.current); };
  }, []);

  const fetchSessions = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    try {
      const result = await apiClient.adminListSessions(userId);
      setSessions(result);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setPermissionDenied(true);
        setError('You no longer have admin access to manage sessions.');
      } else {
        setError('Unable to load sessions for this user.');
      }
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (open) {
      triggerRef.current = document.activeElement as HTMLElement;
      fetchSessions();
    }
  }, [open, fetchSessions]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) {
      triggerRef.current?.focus();
    }
  }, [open]);

  const handleRevoke = async (sessionId: string) => {
    if (confirmId !== sessionId) {
      setConfirmId(sessionId);
      setTimeout(() => setConfirmId(null), 3000);
      return;
    }
    setRevokingId(sessionId);
    setConfirmId(null);
    try {
      await apiClient.adminRevokeSession(userId, sessionId);
      setSessions(prev => prev.filter(s => s.id !== sessionId));
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setPermissionDenied(true);
        setError('You no longer have admin access to manage sessions.');
      } else {
        setError('Unable to revoke session. Please try again.');
        errorTimeoutRef.current = setTimeout(() => setError(null), 4000);
      }
    } finally {
      setRevokingId(null);
    }
  };

  const handleInvalidateAll = async () => {
    if (!invalidateConfirm) {
      setInvalidateConfirm(true);
      setTimeout(() => setInvalidateConfirm(false), 5000);
      return;
    }
    setInvalidating(true);
    setInvalidateConfirm(false);
    try {
      await apiClient.adminInvalidateUserSessions(userId);
      setSessions([]);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setPermissionDenied(true);
        setError('You no longer have admin access to manage sessions.');
      } else {
        setError('Unable to sign out all sessions. Please try again.');
        errorTimeoutRef.current = setTimeout(() => setError(null), 4000);
      }
    } finally {
      setInvalidating(false);
    }
  };

  if (!open) return null;

  return (
    <>
      <div
        className="fixed inset-0 bg-black/50 z-40"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-sessions-title"
        className="fixed right-0 top-0 bottom-0 w-full max-w-[400px] bg-bg-base border-l border-edge z-50 overflow-y-auto p-6"
      >
        <div className="flex items-center justify-between mb-6">
          <h2 id="admin-sessions-title" className="text-sm font-semibold text-content-primary">
            Sessions for {userName}
          </h2>
          <button
            onClick={onClose}
            className="text-content-tertiary hover:text-content-secondary transition-colors"
            aria-label="Close panel"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <AnimatePresence>
          {error && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="text-xs text-status-danger bg-status-danger-subtle rounded-md px-3 py-2 mb-4"
            >
              {error}
              {permissionDenied && (
                <a href="/settings?tab=team" className="block mt-1 text-accent-primary hover:underline">
                  View team settings
                </a>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {loading ? (
          <div className="space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 p-3 rounded-lg bg-surface-secondary/30">
                <Skeleton className="h-4 w-4" variant="circular" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-40" />
                  <Skeleton className="h-3 w-24" />
                </div>
              </div>
            ))}
          </div>
        ) : sessions.length === 0 && !permissionDenied ? (
          <p className="text-xs text-content-tertiary py-4">No active sessions found for this user.</p>
        ) : (
          <div className="space-y-2">
            <AnimatePresence mode="popLayout">
              {sessions.map(session => (
                <motion.div
                  key={session.id}
                  layout
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.2 }}
                  className="flex items-center gap-3 p-3 rounded-lg bg-surface-secondary/30"
                >
                  <DeviceIcon os={session.os} />
                  <div className="flex-1 min-w-0">
                    <span className="text-sm text-content-primary truncate block">
                      {session.deviceName ?? 'Unknown device'}
                    </span>
                    <span className="text-xs text-content-tertiary">
                      Active {timeAgo(session.lastActiveAt)}
                    </span>
                  </div>
                  <button
                    onClick={() => handleRevoke(session.id)}
                    disabled={revokingId === session.id || permissionDenied}
                    className="h-7 px-2.5 text-xs font-medium rounded-md border border-line-subtle transition-all duration-150 disabled:opacity-40"
                    style={{
                      color: confirmId === session.id ? 'var(--status-danger)' : 'var(--text-secondary)',
                      backgroundColor: confirmId === session.id ? 'var(--status-danger-subtle)' : 'transparent',
                    }}
                  >
                    {revokingId === session.id ? '...' : confirmId === session.id ? 'Confirm?' : 'Revoke'}
                  </button>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}

        {sessions.length > 0 && (
          <div className="mt-6 pt-4 border-t border-edge">
            <div className="flex items-start gap-3">
              <AlertTriangle className="h-4 w-4 text-status-warning mt-0.5 shrink-0" />
              <div className="flex-1 space-y-2">
                <p className="text-xs text-content-secondary">
                  Force sign out all sessions for {userName}. They&apos;ll need to sign in again.
                </p>
                <Button
                  variant="warning"
                  size="sm"
                  loading={invalidating}
                  disabled={invalidating || permissionDenied}
                  onClick={handleInvalidateAll}
                >
                  {invalidateConfirm ? 'Confirm Sign Out All?' : 'Sign Out All'}
                </Button>
              </div>
            </div>
            <p className="text-2xs text-content-tertiary mt-3">Admin action logged</p>
          </div>
        )}
      </div>
    </>
  );
}
