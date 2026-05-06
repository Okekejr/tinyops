'use client';

import { forwardRef } from 'react';
import { Clock, Check, X, ChevronDown, ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Kbd } from '@/components/ui/kbd';
import { Tooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { formatRelative } from '@/lib/format-time';
import { ExpiryRing } from './expiry-ring';

interface ApprovalCardProps {
  approval: {
    id: string;
    status: string;
    actionType: string;
    notes?: string | null;
    expiresAt: string;
    requestedBy: string;
    createdAt: string;
    ruleSnapshot?: { name: string; mode?: string } | null;
  };
  requesterName?: string;
  isActive: boolean;
  isConfirmingDeny: boolean;
  denyCountdown: number;
  showShortcuts: boolean;
  canApprove: boolean;
  isRolledBack: boolean;
  isExpired: boolean;
  confirmText: string;
  currentUserId?: string;
  contextOpen?: boolean;
  onContextToggle?: () => void;
  onApprove: () => void;
  onDeny: () => void;
  onCancel?: () => void;
  onSelect: () => void;
}

function formatTimeRemaining(expiresAt: string): string {
  const diff = new Date(expiresAt).getTime() - Date.now();
  if (diff <= 0) return 'Expired';
  const hours = Math.floor(diff / (1000 * 60 * 60));
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h remaining`;
  if (hours > 0) return `${hours}h remaining`;
  return `${Math.floor(diff / (1000 * 60))}m remaining`;
}

function describeAction(actionType: string, mode?: string): string {
  if (actionType === 'enable_production_rule') return 'Will set rule to live mode';
  if (actionType === 'delete_rule_with_history') return 'Will permanently delete this rule';
  if (actionType === 'edit_active_policy') return 'Will modify an active policy';
  return actionType.replace(/_/g, ' ');
}

export const ApprovalCard = forwardRef<HTMLLIElement, ApprovalCardProps>(
  function ApprovalCard(
    {
      approval,
      requesterName,
      isActive,
      isConfirmingDeny,
      denyCountdown,
      showShortcuts,
      canApprove,
      isRolledBack,
      isExpired,
      confirmText,
      currentUserId,
      contextOpen,
      onContextToggle,
      onApprove,
      onDeny,
      onCancel,
      onSelect,
    },
    ref,
  ) {
    const timeRemaining = formatTimeRemaining(approval.expiresAt);
    const timeLeftMs = new Date(approval.expiresAt).getTime() - Date.now();
    const totalWindowMs = new Date(approval.expiresAt).getTime() - new Date(approval.createdAt).getTime();
    const fractionRemaining = totalWindowMs > 0 ? timeLeftMs / totalWindowMs : 0;
    const urgency: 'expired' | 'critical' | 'attentive' | 'calm' = isExpired
      ? 'expired'
      : (fractionRemaining < 0.08 || timeLeftMs < 2 * 60 * 60 * 1000) ? 'critical'
      : fractionRemaining < 0.25 ? 'attentive'
      : 'calm';
    const showContext = contextOpen ?? false;

    return (
      <li
        ref={ref}
        onClick={onSelect}
        aria-current={isActive ? 'true' : undefined}
        className={cn(
          'rounded-xl border p-5 transition-all duration-150 cursor-pointer list-none relative overflow-hidden',
          isConfirmingDeny
            ? 'border-warning/40 bg-warning/[0.03]'
            : isActive
              ? 'border-accent/40 bg-accent/[0.03] ring-1 ring-accent/20'
              : 'border-edge bg-surface-secondary/30 hover:border-edge-secondary',
          isRolledBack && 'bg-warning/5',
          isExpired && 'opacity-60',
        )}
      >
        {urgency === 'critical' && (
          <div className="absolute inset-0 rounded-xl bg-gradient-to-r from-red-500/[0.06] to-transparent pointer-events-none ring-1 ring-red-500/30" />
        )}
        {urgency === 'attentive' && (
          <div className="absolute inset-0 rounded-xl bg-gradient-to-r from-amber-500/[0.05] to-transparent pointer-events-none" />
        )}

        <div className="flex items-start justify-between">
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-content-primary">
              {approval.actionType === 'enable_production_rule'
                ? `Enable "${approval.ruleSnapshot?.name ?? 'rule'}"`
                : `${approval.actionType.replace(/_/g, ' ')} "${approval.ruleSnapshot?.name ?? 'rule'}"`}
              {!approval.ruleSnapshot?.name && (
                <Tooltip content="Rule snapshot data is incomplete. This may be due to data corruption. You can still approve or deny — check the linked rule for full context.">
                  <Badge variant="warning" size="sm" className="ml-2 align-middle">
                    Rule data missing
                  </Badge>
                </Tooltip>
              )}
            </p>
            <p className="text-xs text-content-tertiary mt-0.5">
              {describeAction(approval.actionType, approval.ruleSnapshot?.mode)}
            </p>
            <p className="text-xs text-content-tertiary mt-1">
              Requested by {requesterName ?? 'a team member'} {formatRelative(approval.createdAt)}
            </p>
            {approval.notes && (
              <p className="text-xs text-content-secondary mt-2 italic">&quot;{approval.notes}&quot;</p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0 ml-4">
            {urgency === 'critical' && (
              <Badge variant="danger" size="sm" aria-label={`urgent: expiring in ${Math.max(1, Math.ceil(timeLeftMs / 60000))} minutes`}>
                Expiring soon — {Math.max(1, Math.ceil(timeLeftMs / 60000))}m
              </Badge>
            )}
            {urgency === 'attentive' && (
              <Badge variant="warning" size="sm">{timeRemaining} remaining</Badge>
            )}
            {urgency === 'expired' && (
              <Badge variant="danger" size="sm">Expired</Badge>
            )}
            {urgency === 'calm' && (
              <>
                <ExpiryRing expiresAt={approval.expiresAt} className="hidden sm:block" />
                <div className="flex items-center gap-1.5 text-2xs text-content-tertiary sm:hidden">
                  <Clock className="h-3 w-3" />
                  <span>{timeRemaining}</span>
                </div>
              </>
            )}
          </div>
        </div>

        {approval.ruleSnapshot && (
          <div className="mt-3 pt-3 border-t border-edge/50">
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onContextToggle?.(); }}
              className="flex items-center gap-1.5 text-2xs text-content-tertiary hover:text-content-secondary transition-colors"
            >
              <ChevronDown className={cn('h-3 w-3 transition-transform duration-200', showContext && 'rotate-180')} />
              {showContext ? 'Hide context' : 'Show context'}
              {showShortcuts && <Kbd className="ml-1">C</Kbd>}
            </button>
            <AnimatePresence>
              {showContext && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.25, ease: [0.25, 0.46, 0.45, 0.94] }}
                  className="overflow-hidden"
                >
                  <div className="mt-2 rounded-lg bg-surface-primary p-3 border border-edge text-xs space-y-1.5">
                    <p><span className="text-content-tertiary">Action:</span> <span className="text-content-secondary">{describeAction(approval.actionType, approval.ruleSnapshot.mode)}</span></p>
                    <p><span className="text-content-tertiary">Rule mode:</span> <span className="text-content-secondary">{approval.ruleSnapshot.mode ?? 'live'}</span></p>
                    {approval.notes && (
                      <p><span className="text-content-tertiary">Note:</span> <span className="text-content-secondary">{approval.notes}</span></p>
                    )}
                    <Link
                      href={`/rules/${(approval as unknown as { ruleId?: string }).ruleId ?? ''}`}
                      target="_blank"
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1 text-accent hover:text-accent-muted transition-colors mt-1"
                    >
                      View rule <ExternalLink className="h-3 w-3" />
                    </Link>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {isActive && canApprove && !isExpired && (
          <div className="flex items-center gap-2 mt-4 pt-4 border-t border-edge/50">
            <Button
              size="sm"
              onClick={(e) => { e.stopPropagation(); onApprove(); }}
            >
              <Check className="h-3.5 w-3.5" />
              Approve
              {showShortcuts && <Kbd className="ml-2">A</Kbd>}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={(e) => { e.stopPropagation(); onDeny(); }}
              className={cn(isConfirmingDeny && 'text-warning')}
            >
              <X className="h-3.5 w-3.5" />
              {isConfirmingDeny ? `${confirmText} (${denyCountdown}s)` : 'Deny'}
              {showShortcuts && !isConfirmingDeny && <Kbd className="ml-2">D</Kbd>}
            </Button>
          </div>
        )}

        {isActive && isExpired && (
          <div className="mt-4 pt-4 border-t border-edge/50">
            <p className="text-xs text-content-tertiary">This approval has expired and can no longer be acted on.</p>
          </div>
        )}

        {isActive && currentUserId === approval.requestedBy && !isExpired && (
          <div className="mt-2">
            <button
              onClick={(e) => { e.stopPropagation(); onCancel?.(); }}
              className="text-2xs text-content-tertiary hover:text-content-secondary transition-colors"
            >
              Withdraw this request
            </button>
          </div>
        )}
      </li>
    );
  },
);
