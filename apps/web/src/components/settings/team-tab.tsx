'use client';

import { useState, useEffect, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import { Plus, Users, Mail } from 'lucide-react';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { Skeleton } from '@/components/ui/skeleton';
import { InlineError } from '@/components/ui/inline-error';
import { apiClient } from '@/lib/api-client';
import { MemberRow } from '@/components/team/member-row';
import { InviteModal } from '@/components/team/invite-modal';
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

export function TeamTab() {
  const { data: session } = useSession();
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [invitations, setInvitations] = useState<{ id: string; email: string; role: string; createdAt: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{ type: 'role' | 'remove' | 'transfer'; member: { id: string; name?: string | null }; newRole?: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const currentUserId = session?.user?.id;
  const currentUserRole = (session as { user?: { orgRole?: string } })?.user?.orgRole ?? 'member';
  const canManage = currentUserRole === 'owner' || currentUserRole === 'admin';

  const fetchTeam = useCallback(() => {
    setFetchError(false);
    setLoading(true);
    Promise.all([
      apiClient.getTeamMembers(),
      canManage ? apiClient.getInvitations() : Promise.resolve([]),
    ])
      .then(([m, inv]) => {
        setMembers(m as TeamMember[]);
        setInvitations(inv as { id: string; email: string; role: string; createdAt: string }[]);
      })
      .catch((e) => {
        console.error(e);
        setFetchError(true);
      })
      .finally(() => setLoading(false));
  }, [canManage]);

  useEffect(() => { fetchTeam(); }, [fetchTeam]);

  const handleChangeRoleClick = (memberId: string, newRole: string) => {
    const member = members.find((m) => m.id === memberId);
    setConfirmAction({ type: 'role', member: { id: memberId, name: member?.name }, newRole });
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
      if (confirmAction.type === 'role') {
        await apiClient.changeMemberRole(confirmAction.member.id, confirmAction.newRole!);
        toast.success(`${confirmAction.member.name ?? 'Member'} is now ${confirmAction.newRole === 'admin' ? 'an Admin' : 'a Member'}`);
      } else if (confirmAction.type === 'remove') {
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

  if (loading) {
    return (
      <div className="space-y-4">
        {[1, 2].map((i) => (
          <div key={i} className="flex items-center gap-3 p-4">
            <Skeleton className="h-8 w-8 rounded-full" />
            <div className="space-y-1.5">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-44" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (fetchError) {
    return (
      <InlineError
        message="Could not load team members"
        detail="Check your connection and try again."
        onRetry={fetchTeam}
        retrying={loading}
      />
    );
  }

  const isOnlyOwner = members.length === 1;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-content-primary">
          Team Members ({members.length})
        </h3>
        {canManage && (
          <Button size="sm" onClick={() => setInviteOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Invite
          </Button>
        )}
      </div>

      {isOnlyOwner && canManage && (
        <div className="rounded-xl border border-dashed border-accent/30 bg-accent/[0.02] p-6 text-center">
          <Users className="h-7 w-7 text-accent mx-auto mb-3" />
          <p className="text-sm font-medium text-content-primary mb-1">
            Your team plan is active!
          </p>
          <p className="text-xs text-content-tertiary mb-4">
            Invite your first teammate to start collaborating.
          </p>
          <Button size="sm" onClick={() => setInviteOpen(true)}>
            Invite Team Member
          </Button>
        </div>
      )}

      <div className="rounded-xl border border-edge divide-y divide-edge">
        {members.map((m) => (
          <MemberRow
            key={m.id}
            id={m.id}
            name={m.name}
            email={m.email}
            role={m.role}
            avatarUrl={m.avatarUrl}
            isCurrentUser={m.userId === currentUserId}
            currentUserRole={currentUserRole}
            onChangeRole={handleChangeRoleClick}
            onRemove={handleRemoveClick}
            onTransferOwnership={handleTransferClick}
          />
        ))}
      </div>

      {canManage && invitations.length > 0 && (
        <div className="space-y-3">
          <h4 className="text-xs font-medium text-content-tertiary uppercase tracking-wider">
            Pending Invitations ({invitations.length})
          </h4>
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
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleRevokeInvitation(inv.id)}
                >
                  Revoke
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {canManage && <ApprovalSettingsSection />}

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
          confirmAction?.type === 'role'
            ? 'Change role?'
            : confirmAction?.type === 'remove'
              ? 'Remove member?'
              : 'Transfer ownership?'
        }
        description={
          confirmAction?.type === 'role'
            ? `Change ${confirmAction.member.name ?? 'this member'}'s role to ${confirmAction.newRole}.${confirmAction.newRole === 'member' ? ' They will no longer be able to approve requests, delete rules, or manage team members.' : ''}`
            : confirmAction?.type === 'remove'
              ? `${confirmAction?.member.name ?? 'This member'} will lose access to all rules and configurations.`
              : `${confirmAction?.member.name ?? 'This member'} will become the owner and you will become an admin.`
        }
        confirmLabel={
          confirmAction?.type === 'role'
            ? 'Change role'
            : confirmAction?.type === 'remove'
              ? 'Remove'
              : 'Transfer'
        }
        confirmingLabel={
          confirmAction?.type === 'role'
            ? 'Changing...'
            : confirmAction?.type === 'remove'
              ? 'Removing...'
              : 'Transferring...'
        }
        confirming={confirming}
      />
    </div>
  );
}
