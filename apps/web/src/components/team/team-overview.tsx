'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { Users, ShieldCheck, Mail } from 'lucide-react';
import { cn } from '@/lib/utils';

interface TeamOverviewProps {
  memberCount: number;
  seatLimit: number;
  roleCounts: { owner: number; admin: number; member: number };
  pendingCount: number;
  lastInviteSent?: string;
  onSeatsClick: () => void;
  onRolesClick: (role: string) => void;
  onPendingClick: () => void;
}

function AnimatedNumber({ value }: { value: number }) {
  const prefersReducedMotion = useReducedMotion();
  return (
    <motion.span
      key={value}
      initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
    >
      {value}
    </motion.span>
  );
}

export function TeamOverview({
  memberCount,
  seatLimit,
  roleCounts,
  pendingCount,
  lastInviteSent,
  onSeatsClick,
  onRolesClick,
  onPendingClick,
}: TeamOverviewProps) {
  const percentage = seatLimit > 0 ? (memberCount / seatLimit) * 100 : 0;
  const isNearLimit = percentage > 80;
  const isAtLimit = memberCount >= seatLimit && seatLimit > 0;

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-8">
      {/* Seats card */}
      <button
        onClick={onSeatsClick}
        className="rounded-xl border border-edge bg-surface-secondary/30 p-4 text-left hover:bg-surface-secondary/50 transition-colors group"
        aria-live="polite"
      >
        <div className="flex items-center gap-2 mb-3">
          <Users className="h-4 w-4 text-content-tertiary" />
          <span className="text-2xs font-medium text-content-tertiary uppercase tracking-wider">Members</span>
        </div>
        <p className="text-lg font-bold text-content-primary mb-2">
          <AnimatedNumber value={memberCount} />
        </p>
        {seatLimit > 0 && (
          <>
            <div className="h-1.5 rounded-full bg-surface-tertiary overflow-hidden mb-1.5">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${Math.min(percentage, 100)}%` }}
                transition={{ duration: 0.6, ease: [0.25, 0.46, 0.45, 0.94] }}
                className={cn('h-full rounded-full', isAtLimit ? 'bg-danger' : isNearLimit ? 'bg-warning' : 'bg-accent')}
              />
            </div>
            <p className={cn('text-2xs', isAtLimit ? 'text-danger' : isNearLimit ? 'text-warning' : 'text-content-tertiary')}>
              {memberCount} / {seatLimit} seats used
              {isAtLimit && ' — upgrade to add more'}
            </p>
          </>
        )}
      </button>

      {/* Roles card */}
      <button
        onClick={() => onRolesClick('all')}
        className="rounded-xl border border-edge bg-surface-secondary/30 p-4 text-left hover:bg-surface-secondary/50 transition-colors group"
        aria-live="polite"
      >
        <div className="flex items-center gap-2 mb-3">
          <ShieldCheck className="h-4 w-4 text-content-tertiary" />
          <span className="text-2xs font-medium text-content-tertiary uppercase tracking-wider">Roles</span>
        </div>
        <div className="space-y-1.5">
          {roleCounts.owner > 0 && (
            <div className="flex items-center justify-between">
              <span className="text-xs text-content-secondary">Owner</span>
              <span className="text-xs font-medium text-content-primary">{roleCounts.owner}</span>
            </div>
          )}
          <div className="flex items-center justify-between">
            <span className="text-xs text-content-secondary">Admin</span>
            <span className="text-xs font-medium text-content-primary">{roleCounts.admin}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-xs text-content-secondary">Member</span>
            <span className="text-xs font-medium text-content-primary">{roleCounts.member}</span>
          </div>
        </div>
      </button>

      {/* Pending card */}
      <button
        onClick={onPendingClick}
        className="rounded-xl border border-edge bg-surface-secondary/30 p-4 text-left hover:bg-surface-secondary/50 transition-colors group"
        aria-live="polite"
      >
        <div className="flex items-center gap-2 mb-3">
          <Mail className="h-4 w-4 text-content-tertiary" />
          <span className="text-2xs font-medium text-content-tertiary uppercase tracking-wider">Pending</span>
        </div>
        <p className="text-lg font-bold text-content-primary mb-1">
          <AnimatedNumber value={pendingCount} />
        </p>
        <p className="text-2xs text-content-tertiary">
          {pendingCount === 0 ? 'No pending invitations' : `Invite${pendingCount > 1 ? 's' : ''}${lastInviteSent ? ` · sent ${lastInviteSent}` : ''}`}
        </p>
      </button>
    </div>
  );
}
