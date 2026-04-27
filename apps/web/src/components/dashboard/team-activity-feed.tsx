'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Users, AlertCircle, RefreshCw, Check, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api-client';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { StaggerList, StaggerItem } from '@/components/ui/motion';
import type { AuditEvent, AuditAction } from '@tinyops/shared';
import { cn } from '@/lib/utils';

const IMPORTANT_ACTIONS: AuditAction[] = [
  'rule.created', 'rule.deleted', 'rule.mode_changed',
  'policy.created', 'policy.deleted',
  'approval.requested', 'approval.approved', 'approval.denied',
  'team.member_invited', 'team.member_removed', 'team.member_role_changed',
];

type DotColor = 'success' | 'accent' | 'danger' | 'warning';

function getActionDotColor(action: string): DotColor {
  if (action.includes('created') || action.includes('approved') || action.includes('activated') || action.includes('connected')) return 'success';
  if (action.includes('deleted') || action.includes('denied') || action.includes('deactivated') || action.includes('disconnected') || action.includes('removed')) return 'danger';
  if (action.includes('requested') || action.includes('pending')) return 'warning';
  return 'accent';
}

function formatActionVerb(action: string): string {
  const parts = action.split('.');
  if (parts.length < 2) return action;
  const verb = parts[1].replace(/_/g, ' ');
  return verb;
}

function formatRelativeTime(value: string | Date): string {
  const diff = Date.now() - new Date(value).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

const dotColorClass: Record<DotColor, string> = {
  success: 'bg-success',
  accent: 'bg-accent',
  danger: 'bg-danger',
  warning: 'bg-warning',
};

interface Props {
  canManageMembers?: boolean;
  onInviteClick?: () => void;
}

export function TeamActivityFeed({ canManageMembers, onInviteClick }: Props) {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const intervalRef = useRef<ReturnType<typeof setInterval>>();

  const fetchActivity = useCallback(() => {
    apiClient
      .getTeamActivity({ pageSize: 20 })
      .then((res) => {
        setEvents(res.data);
        setError(null);
      })
      .catch(() => setError('Unable to load activity'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchActivity();
    intervalRef.current = setInterval(fetchActivity, 30_000);
    return () => clearInterval(intervalRef.current);
  }, [fetchActivity]);

  const filtered = showAll
    ? events
    : events.filter((e) => IMPORTANT_ACTIONS.includes(e.action));

  if (loading) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5">
        <Skeleton className="h-5 w-32 mb-4" />
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="h-7 w-7 rounded-full" />
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-3 w-12 ml-auto" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5">
        <h3 className="text-sm font-medium text-content-primary mb-4">Team Activity</h3>
        <div className="flex flex-col items-center gap-3 py-4">
          <AlertCircle className="h-5 w-5 text-danger" />
          <p className="text-xs text-content-tertiary">{error}</p>
          <Button variant="ghost" size="sm" onClick={fetchActivity}>
            <RefreshCw className="h-3 w-3" />
            Retry
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary p-5" aria-live="polite">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-medium text-content-primary">Team Activity</h3>
        <button
          onClick={() => setShowAll(!showAll)}
          className="text-2xs text-content-tertiary hover:text-content-secondary transition-colors"
        >
          {showAll ? 'Important only' : 'Show all'}
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <Users className="h-6 w-6 text-content-tertiary" />
          <p className="text-xs text-content-tertiary">
            {canManageMembers
              ? "Your team's activity will appear here"
              : "Your team's activity will appear here once your team starts collaborating"}
          </p>
          {canManageMembers && onInviteClick && (
            <Button variant="secondary" size="sm" onClick={onInviteClick}>
              Invite Team Members
            </Button>
          )}
        </div>
      ) : (
        <StaggerList className="space-y-0.5">
          <AnimatePresence>
            {filtered.map((event) => {
              const dotColor = getActionDotColor(event.action);
              return (
                <StaggerItem key={event.id}>
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    className="flex items-center gap-3 py-2 px-2 rounded-lg hover:bg-surface-tertiary/30 transition-colors duration-150"
                  >
                    <Avatar
                      name={event.actorName}
                      email={event.actorEmail}
                      size="sm"
                    />
                    <div className="flex-1 min-w-0 flex items-center gap-1.5">
                      <div className={cn('h-1.5 w-1.5 rounded-full shrink-0', dotColorClass[dotColor])} />
                      <span className="text-xs font-medium text-content-primary truncate">
                        {event.actorName ?? event.actorEmail?.split('@')[0] ?? 'Unknown'}
                      </span>
                      <span className="text-xs text-content-tertiary truncate">
                        {formatActionVerb(event.action)}
                      </span>
                      {event.resourceName && (
                        <span className="text-xs text-content-secondary truncate hover:text-accent transition-colors">
                          {event.resourceName}
                        </span>
                      )}
                    </div>
                    {event.action === 'approval.requested' && canManageMembers && event.resourceId && (
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={async (e) => {
                            e.stopPropagation();
                            try {
                              await apiClient.approveRequest(event.resourceId!);
                              toast.success('Approved');
                              fetchActivity();
                            } catch (err) { toast.error((err as Error).message); }
                          }}
                        >
                          <Check className="h-3 w-3" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={async (e) => {
                            e.stopPropagation();
                            try {
                              await apiClient.denyRequest(event.resourceId!);
                              toast.success('Denied');
                              fetchActivity();
                            } catch (err) { toast.error((err as Error).message); }
                          }}
                        >
                          <X className="h-3 w-3" />
                        </Button>
                      </div>
                    )}
                    {event.createdAt && (
                      <span className="text-2xs text-content-tertiary shrink-0">
                        {formatRelativeTime(event.createdAt)}
                      </span>
                    )}
                  </motion.div>
                </StaggerItem>
              );
            })}
          </AnimatePresence>
        </StaggerList>
      )}
    </div>
  );
}
