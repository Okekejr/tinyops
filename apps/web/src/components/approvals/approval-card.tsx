'use client';

import { forwardRef } from 'react';
import { Clock, Check, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { cn } from '@/lib/utils';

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
  onApprove: () => void;
  onDeny: () => void;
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

function formatRelativeTime(value: string): string {
  const diff = Date.now() - new Date(value).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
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
      onApprove,
      onDeny,
      onSelect,
    },
    ref,
  ) {
    const timeRemaining = formatTimeRemaining(approval.expiresAt);
    const isExpiring = !isExpired && new Date(approval.expiresAt).getTime() - Date.now() < 3600000;

    return (
      <li
        ref={ref}
        onClick={onSelect}
        aria-current={isActive ? 'true' : undefined}
        className={cn(
          'rounded-xl border p-5 transition-all duration-150 cursor-pointer list-none',
          isConfirmingDeny
            ? 'border-warning/40 bg-warning/[0.03]'
            : isActive
              ? 'border-accent/40 bg-accent/[0.03] ring-1 ring-accent/20'
              : 'border-edge bg-surface-secondary/30 hover:border-edge-secondary',
          isRolledBack && 'bg-warning/5',
          isExpired && 'opacity-60',
        )}
      >
        <div className="flex items-start justify-between">
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-content-primary">
              {approval.actionType === 'enable_production_rule'
                ? `Enable "${approval.ruleSnapshot?.name ?? 'rule'}"`
                : `${approval.actionType.replace(/_/g, ' ')} "${approval.ruleSnapshot?.name ?? 'rule'}"`}
            </p>
            <p className="text-xs text-content-tertiary mt-0.5">
              {describeAction(approval.actionType, approval.ruleSnapshot?.mode)}
            </p>
            <p className="text-xs text-content-tertiary mt-1">
              Requested by {requesterName ?? 'a team member'} — {formatRelativeTime(approval.createdAt)}
            </p>
            {approval.notes && (
              <p className="text-xs text-content-secondary mt-2 italic">&quot;{approval.notes}&quot;</p>
            )}
          </div>
          <div className="flex items-center gap-1.5 text-2xs text-content-tertiary shrink-0 ml-4">
            <Clock className="h-3 w-3" />
            <span className={cn(isExpired && 'text-danger', isExpiring && 'text-warning')}>
              {isExpired ? 'Expired' : timeRemaining}
            </span>
          </div>
        </div>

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
      </li>
    );
  },
);
