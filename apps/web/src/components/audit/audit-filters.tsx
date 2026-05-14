'use client';

import { cn } from '@/lib/utils';

interface AuditFiltersProps {
  action: string;
  actorId: string;
  resourceType: string;
  dateRange: string;
  search: string;
  members: { id: string; name: string | null; email: string }[];
  membersDisabled?: boolean;
  membersDisabledTitle?: string;
  onActionChange: (value: string) => void;
  onActorIdChange: (value: string) => void;
  onResourceTypeChange: (value: string) => void;
  onDateRangeChange: (value: string) => void;
  onSearchChange: (value: string) => void;
}

const selectClass =
  'h-8 px-2.5 rounded-lg bg-surface-secondary border border-edge text-xs text-content-primary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all appearance-none cursor-pointer';

const actionOptions = [
  { value: '', label: 'All Actions' },
  { value: 'rule.created', label: 'Rule Created' },
  { value: 'rule.edited', label: 'Rule Edited' },
  { value: 'rule.deleted', label: 'Rule Deleted' },
  { value: 'rule.toggled', label: 'Rule Toggled' },
  { value: 'rule.mode_changed', label: 'Mode Changed' },
  { value: 'approval.requested', label: 'Approval Requested' },
  { value: 'approval.approved', label: 'Approved' },
  { value: 'approval.denied', label: 'Denied' },
  { value: 'approval.auto_expired', label: 'Auto-expired' },
  { value: 'approval.cancelled', label: 'Cancelled' },
  { value: 'team.member_invited', label: 'Member Invited' },
  { value: 'team.member_removed', label: 'Member Removed' },
  { value: 'team.member_role_changed', label: 'Role Changed' },
  { value: 'security.token_rejected', label: 'Blocked: invalid token' },
  { value: 'security.token_invalidated', label: 'Token invalidated' },
  { value: 'security.session_revoked', label: 'Session revoked' },
  { value: 'security.sessions_cleared', label: 'All sessions cleared' },
  { value: 'security.forced_signout', label: 'Forced sign-out' },
  { value: 'security.config_updated', label: 'Security config updated' },
];

const resourceOptions = [
  { value: '', label: 'All Resources' },
  { value: 'rule', label: 'Rules' },
  { value: 'policy', label: 'Policies' },
  { value: 'team', label: 'Team' },
  { value: 'approval', label: 'Approvals' },
  { value: 'integration', label: 'Integrations' },
  { value: 'freeze', label: 'Freeze Windows' },
  { value: 'auth', label: 'Authentication' },
];

const dateOptions = [
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
  { value: 'all', label: 'All time' },
];

export function AuditFilters({
  action,
  actorId,
  resourceType,
  dateRange,
  search,
  members,
  membersDisabled,
  membersDisabledTitle,
  onActionChange,
  onActorIdChange,
  onResourceTypeChange,
  onDateRangeChange,
  onSearchChange,
}: AuditFiltersProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        value={action}
        onChange={(e) => onActionChange(e.target.value)}
        className={selectClass}
        aria-label="Filter by action"
      >
        {actionOptions.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>

      <select
        value={actorId}
        onChange={(e) => onActorIdChange(e.target.value)}
        className={cn(selectClass, membersDisabled && 'opacity-50 cursor-not-allowed')}
        aria-label="Filter by member"
        disabled={membersDisabled}
        title={membersDisabled ? membersDisabledTitle : undefined}
      >
        <option value="">All Members</option>
        {members.map((m) => (
          <option key={m.id} value={m.id}>{m.name ?? m.email}</option>
        ))}
      </select>

      <select
        value={resourceType}
        onChange={(e) => onResourceTypeChange(e.target.value)}
        className={selectClass}
        aria-label="Filter by resource type"
      >
        {resourceOptions.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>

      <select
        value={dateRange}
        onChange={(e) => onDateRangeChange(e.target.value)}
        className={selectClass}
        role="listbox"
        aria-label="Filter by date range"
      >
        {dateOptions.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>

      <input
        type="text"
        value={search}
        onChange={(e) => onSearchChange(e.target.value)}
        placeholder="Search resources..."
        className={cn(selectClass, 'w-48')}
        aria-label="Search audit events"
      />
    </div>
  );
}
