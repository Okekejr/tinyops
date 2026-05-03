'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { Plus, Users, Mail } from 'lucide-react';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { Skeleton } from '@/components/ui/skeleton';
import { PageTransition, StaggerList, StaggerItem } from '@/components/ui/motion';
import { SectionErrorBoundary } from '@/components/ui/section-error-boundary';
import { InlineError } from '@/components/ui/inline-error';
import { apiClient } from '@/lib/api-client';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { MemberRow } from '@/components/team/member-row';
import { InviteModal } from '@/components/team/invite-modal';
import { TeamOverview } from '@/components/team/team-overview';
import { MemberFilter } from '@/components/team/member-filter';
import { PermissionsMatrix } from '@/components/team/permissions-matrix';
import type { TeamMember } from '@tinyops/shared';

const APPROVAL_SETTINGS_OPTIONS = [
  { key: 'enable_production_rule', label: 'When someone tries to enable a rule that affects live repositories' },
  { key: 'delete_rule_with_history', label: 'When someone tries to delete a rule that has execution history' },
  { key: 'edit_active_policy', label: 'When someone tries to edit a policy that is currently active' },
];

function ApprovalSettingsSection() {
  const [settings, setSettings] = useState<{ requireApprovalFor: string[] }>({ requireApprovalFor: [] });
  const [loaded, setLoaded] = useState(false);
  const [fetchError, setFetchError] = useState(false);

  const fetchSettings = useCallback(() => {
    setFetchError(false);
    setLoaded(false);
    apiClient.getApprovalSettings().then((data) => {
      if (data && Array.isArray((data as { requireApprovalFor?: string[] }).requireApprovalFor)) {
        setSettings({ requireApprovalFor: (data as { requireApprovalFor: string[] }).requireApprovalFor });
      }
      setLoaded(true);
    }).catch((e) => { console.error(e); setFetchError(true); setLoaded(true); });
  }, []);

  useEffect(() => { fetchSettings(); }, [fetchSettings]);

  const toggle = async (key: string) => {
    const current = settings.requireApprovalFor;
    const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
    const updated = { ...settings, requireApprovalFor: next };
    setSettings(updated);
    try {
      await apiClient.updateApprovalSettings(updated);
      toast.success('Approval settings updated');
    } catch (e) {
      showErrorToast(e);
      setSettings(settings);
    }
  };

  if (!loaded) return null;

  if (fetchError) {
    return (
      <div className="space-y-3 mt-8 pt-6 border-t border-edge">
        <h4 className="text-sm font-medium text-content-primary">Approval Settings</h4>
        <InlineError
          compact
          message="Could not load approval settings."
          onRetry={fetchSettings}
          retrying={!loaded}
        />
      </div>
    );
  }

  return (
    <div className="space-y-3 mt-8 pt-6 border-t border-edge">
      <h4 className="text-sm font-medium text-content-primary">Approval Settings</h4>
      <p className="text-2xs text-content-tertiary">Require admin approval before certain actions take effect.</p>
      <div className="space-y-2.5">
        {APPROVAL_SETTINGS_OPTIONS.map((opt) => (
          <label key={opt.key} className="flex items-start gap-3 text-xs text-content-secondary cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5 accent-accent"
              checked={settings.requireApprovalFor.includes(opt.key)}
              onChange={() => toggle(opt.key)}
            />
            <span>{opt.label}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

export default function TeamPage() {
  const router = useRouter();
  const { data: session } = useSession();
  const { billingStatus } = useBillingStatus();
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [invitations, setInvitations] = useState<{ id: string; email: string; role: string; createdAt: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [confirmAction, setConfirmAction] = useState<{ type: 'remove' | 'transfer'; member: { id: string; name?: string | null } } | null>(null);
  const [confirming, setConfirming] = useState(false);

  const pendingRef = useRef<HTMLDivElement>(null);
  const membersRef = useRef<HTMLDivElement>(null);

  const currentUserId = session?.user?.id;
  const currentUserRole = (session as { user?: { orgRole?: string } })?.user?.orgRole ?? 'member';
  const canManage = currentUserRole === 'owner' || currentUserRole === 'admin';

  const seatLimit = billingStatus?.usage?.integrations?.limit ?? 10;

  const fetchTeam = useCallback(() => {
    setFetchError(false);
    Promise.all([
      apiClient.getTeamMembers(),
      canManage ? apiClient.getInvitations() : Promise.resolve([]),
    ])
      .then(([m, inv]) => {
        setMembers(m as TeamMember[]);
        setInvitations(inv as { id: string; email: string; role: string; createdAt: string }[]);
      })
      .catch(() => { setFetchError(true); })
      .finally(() => setLoading(false));
  }, [canManage]);

  useEffect(() => { fetchTeam(); }, [fetchTeam]);

  const roleCounts = useMemo(() => {
    const counts = { owner: 0, admin: 0, member: 0 };
    for (const m of members) {
      if (m.role in counts) counts[m.role as keyof typeof counts]++;
    }
    return counts;
  }, [members]);

  const filteredMembers = useMemo(() => {
    let result = members;
    if (roleFilter !== 'all') {
      result = result.filter((m) => m.role === roleFilter);
    }
    if (search) {
      const q = search.toLowerCase();
      result = result.filter((m) =>
        (m.name?.toLowerCase().includes(q)) || m.email.toLowerCase().includes(q),
      );
    }
    return result;
  }, [members, roleFilter, search]);

  const groupedMembers = useMemo(() => {
    const groups: { role: string; label: string; members: TeamMember[] }[] = [];
    const roleOrder = ['owner', 'admin', 'member'];
    for (const role of roleOrder) {
      const group = filteredMembers.filter((m) => m.role === role);
      if (group.length > 0) {
        groups.push({ role, label: `${role.charAt(0).toUpperCase() + role.slice(1)}s`, members: group });
      }
    }
    return groups;
  }, [filteredMembers]);

  const handleChangeRole = async (memberId: string, newRole: string) => {
    const member = members.find((m) => m.id === memberId);
    try {
      await apiClient.changeMemberRole(memberId, newRole);
      toast.success(`${member?.name ?? 'Member'} is now ${newRole === 'admin' ? 'an Admin' : 'a Member'}`, {
        duration: 8000,
        action: {
          label: 'Undo',
          onClick: async () => {
            const prevRole = newRole === 'admin' ? 'member' : 'admin';
            try {
              await apiClient.changeMemberRole(memberId, prevRole);
              fetchTeam();
              toast.success('Role reverted');
            } catch { /* best effort */ }
          },
        },
      });
      fetchTeam();
    } catch (e) {
      showErrorToast(e);
    }
  };

  const handleRemoveClick = (memberId: string) => {
    const member = members.find((m) => m.id === memberId);
    setConfirmAction({ type: 'remove', member: { id: memberId, name: member?.name } });
  };

  const handleTransferClick = (memberId: string) => {
    const member = members.find((m) => m.id === memberId);
    setConfirmAction({ type: 'transfer', member: { id: memberId, name: member?.name } });
  };

  const handleConfirmAction = async () => {
    if (!confirmAction) return;
    setConfirming(true);
    try {
      if (confirmAction.type === 'remove') {
        await apiClient.removeMember(confirmAction.member.id);
        toast.success('Member removed');
      } else {
        const member = members.find((m) => m.id === confirmAction.member.id);
        await apiClient.transferOwnership(member?.userId ?? confirmAction.member.id);
        toast.success('Ownership transferred');
      }
      fetchTeam();
    } catch (e) {
      showErrorToast(e);
    } finally {
      setConfirming(false);
      setConfirmAction(null);
    }
  };

  const handleRevokeInvitation = async (id: string) => {
    try {
      await apiClient.revokeInvitation(id);
      toast.success('Invitation revoked');
      fetchTeam();
    } catch (e) {
      showErrorToast(e);
    }
  };

  const lastInviteDate = invitations.length > 0
    ? new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(
        Math.round((new Date(invitations[0].createdAt).getTime() - Date.now()) / (1000 * 60 * 60 * 24)),
        'day',
      )
    : undefined;

  if (loading) {
    return (
      <PageTransition>
        <div className="mb-8">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-4 w-56 mt-2" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-8">
          {[1, 2, 3].map((i) => <Skeleton key={i} className="h-28 rounded-xl" />)}
        </div>
        <div className="space-y-3">
          {[1, 2, 3].map((i) => <Skeleton key={i} className="h-14 rounded-lg" />)}
        </div>
      </PageTransition>
    );
  }

  if (fetchError) {
    return (
      <PageTransition>
        <div className="mb-8">
          <h2 className="text-xl font-semibold text-content-primary tracking-tight">Team</h2>
        </div>
        <InlineError message="Unable to load team members" detail="Check your connection and try again." onRetry={() => { setLoading(true); fetchTeam(); }} retrying={loading} />
      </PageTransition>
    );
  }

  return (
    <PageTransition>
      <div className="mb-8 flex items-center justify-between">
        <div>
          <h2 className="text-xl font-semibold text-content-primary tracking-tight">Team</h2>
          <p className="text-sm text-content-tertiary mt-1">Manage members, roles, and permissions</p>
        </div>
        {canManage && (
          <Button size="sm" onClick={() => setInviteOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Invite
          </Button>
        )}
      </div>

      <SectionErrorBoundary fallbackMessage="Unable to load team">
        <TeamOverview
          memberCount={members.length}
          seatLimit={seatLimit as number}
          roleCounts={roleCounts}
          pendingCount={invitations.length}
          lastInviteSent={lastInviteDate}
          onSeatsClick={() => router.push('/settings?tab=billing')}
          onRolesClick={(role) => { setRoleFilter(role); membersRef.current?.scrollIntoView({ behavior: 'smooth' }); }}
          onPendingClick={() => pendingRef.current?.scrollIntoView({ behavior: 'smooth' })}
        />

        {/* Solo owner empty state */}
        {members.length === 1 && canManage && (
          <div className="rounded-xl border border-dashed border-accent/30 bg-accent/[0.02] p-6 text-center mb-8">
            <Users className="h-7 w-7 text-accent mx-auto mb-3" />
            <p className="text-sm font-medium text-content-primary mb-1">Your team plan is active!</p>
            <p className="text-xs text-content-tertiary mb-4">Invite your first teammate to start collaborating.</p>
            <Button size="sm" onClick={() => setInviteOpen(true)}>Invite Team Member</Button>
          </div>
        )}

        {/* Search + Filter */}
        <div ref={membersRef}>
          <MemberFilter
            search={search}
            onSearchChange={setSearch}
            roleFilter={roleFilter}
            onRoleFilterChange={setRoleFilter}
            totalCount={members.length}
            filteredCount={filteredMembers.length}
          />
        </div>

        {/* Grouped member list */}
        {filteredMembers.length === 0 ? (
          <div className="rounded-xl border border-edge bg-surface-secondary/30 p-8 text-center">
            <p className="text-sm text-content-secondary mb-2">No members match &lsquo;{search}&rsquo;</p>
            <button
              onClick={() => { setSearch(''); setRoleFilter('all'); }}
              className="text-2xs text-accent hover:underline"
            >
              Clear filters
            </button>
          </div>
        ) : (
          <StaggerList className="space-y-6">
            {groupedMembers.map((group) => (
              <StaggerItem key={group.role}>
                <h3 className="text-xs font-medium text-content-tertiary uppercase tracking-wider mb-2">
                  {group.label} ({group.members.length})
                </h3>
                <div className="rounded-xl border border-edge divide-y divide-edge">
                  {group.members.map((m) => (
                    <MemberRow
                      key={m.id}
                      id={m.id}
                      name={m.name}
                      email={m.email}
                      role={m.role}
                      avatarUrl={m.avatarUrl}
                      isCurrentUser={m.userId === currentUserId}
                      currentUserRole={currentUserRole}
                      onChangeRole={handleChangeRole}
                      onRemove={handleRemoveClick}
                      onTransferOwnership={handleTransferClick}
                    />
                  ))}
                </div>
              </StaggerItem>
            ))}
          </StaggerList>
        )}

        {/* Pending invitations */}
        {canManage && invitations.length > 0 && (
          <div ref={pendingRef} className="mt-8">
            <h3 className="text-xs font-medium text-content-tertiary uppercase tracking-wider mb-3">
              Pending Invitations ({invitations.length})
            </h3>
            <div className="rounded-xl border border-edge divide-y divide-edge">
              {invitations.map((inv) => (
                <div key={inv.id} className="flex items-center gap-3 px-4 py-3">
                  <Mail className="h-4 w-4 text-content-tertiary shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-content-secondary truncate">{inv.email}</p>
                  </div>
                  <Badge variant="default" className="capitalize">{inv.role}</Badge>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={async () => {
                      try { await apiClient.resendInvitation(inv.id); toast.success('Invitation resent'); } catch (e) { showErrorToast(e); }
                    }}
                  >
                    Resend
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => handleRevokeInvitation(inv.id)}>
                    Revoke
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Permissions matrix */}
        <PermissionsMatrix />

        {/* Approval settings */}
        {canManage && <ApprovalSettingsSection />}
      </SectionErrorBoundary>

      <InviteModal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        onInvited={fetchTeam}
      />

      <ConfirmationModal
        open={!!confirmAction}
        onConfirm={handleConfirmAction}
        onCancel={() => setConfirmAction(null)}
        title={
          confirmAction?.type === 'remove'
            ? 'Remove member?'
            : 'Transfer ownership?'
        }
        description={
          confirmAction?.type === 'remove'
            ? `${confirmAction.member.name ?? 'This member'} will lose access to all rules and configurations.`
            : `${confirmAction?.member.name ?? 'This member'} will become the owner and you will become an admin.`
        }
        confirmLabel={confirmAction?.type === 'remove' ? 'Remove' : 'Transfer'}
        confirmingLabel={confirmAction?.type === 'remove' ? 'Removing...' : 'Transferring...'}
        confirming={confirming}
      />
    </PageTransition>
  );
}
