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
import { Pagination } from '@/components/ui/pagination';
import { apiClient } from '@/lib/api-client';
import { logger } from '@/lib/logger';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { MemberRow } from '@/components/team/member-row';
import { InviteModal } from '@/components/team/invite-modal';
import { TeamOverview } from '@/components/team/team-overview';
import { MemberFilter } from '@/components/team/member-filter';
import { PermissionsMatrix } from '@/components/team/permissions-matrix';
import { cn } from '@/lib/utils';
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
    }).catch(() => { setFetchError(true); setLoaded(true); });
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

  if (!loaded) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-5 w-48" />
        <div className="space-y-4 mt-3">
          <div className="flex items-center justify-between">
            <Skeleton className="h-4 w-56" />
            <Skeleton className="h-5 w-10 rounded-full" />
          </div>
          <div className="flex items-center justify-between">
            <Skeleton className="h-4 w-44" />
            <Skeleton className="h-5 w-10 rounded-full" />
          </div>
        </div>
      </div>
    );
  }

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
  const [membersData, setMembersData] = useState<{ data: TeamMember[]; total: number; page: number; pageSize: number } | null>(null);
  const [displayData, setDisplayData] = useState<{ data: TeamMember[]; total: number; page: number; pageSize: number } | null>(null);
  const [invitations, setInvitations] = useState<{ id: string; email: string; role: string; createdAt: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [isPending, setIsPending] = useState(false);
  const [fetchError, setFetchError] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [confirmAction, setConfirmAction] = useState<{ type: 'remove'; member: { id: string; name?: string | null } } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [stats, setStats] = useState<{ role: string; count: number }[]>([]);

  const debouncedSearch = useDebouncedValue(search, 300);
  const pendingRef = useRef<HTMLDivElement>(null);
  const membersRef = useRef<HTMLDivElement>(null);

  const currentUserId = session?.user?.id;
  const currentUserRole = (session as { user?: { orgRole?: string } })?.user?.orgRole ?? 'member';
  const canManage = currentUserRole === 'owner' || currentUserRole === 'admin';

  const seatLimit = billingStatus?.usage?.integrations?.limit ?? 10;

  useEffect(() => { setPage(1); }, [debouncedSearch, roleFilter]);

  const fetchMembers = useCallback(() => {
    if (displayData) setIsPending(true);
    apiClient.getTeamMembers({
      page,
      pageSize: 50,
      search: debouncedSearch || undefined,
      role: roleFilter === 'all' ? undefined : roleFilter,
    })
      .then((result) => {
        setMembersData(result);
        setDisplayData(result);
        setIsPending(false);
      })
      .catch(() => { setFetchError(true); setIsPending(false); })
      .finally(() => setLoading(false));
  }, [page, debouncedSearch, roleFilter]);

  const [invitationsError, setInvitationsError] = useState(false);
  const [statsError, setStatsError] = useState(false);

  const fetchInvitations = useCallback(() => {
    if (canManage) {
      setInvitationsError(false);
      apiClient.getInvitations()
        .then((inv) => setInvitations(inv as { id: string; email: string; role: string; createdAt: string }[]))
        .catch((err) => { setInvitationsError(true); logger.error('Failed to load invitations', { err }); });
    }
  }, [canManage]);

  const fetchStats = useCallback(() => {
    setStatsError(false);
    apiClient.getTeamStats()
      .then(setStats)
      .catch((err) => { setStatsError(true); logger.error('Failed to load team stats', { err }); });
  }, []);

  useEffect(() => { fetchMembers(); }, [fetchMembers]);
  useEffect(() => { fetchInvitations(); fetchStats(); }, [fetchInvitations, fetchStats]);

  const roleCounts = useMemo(() => {
    const counts = { owner: 0, admin: 0, member: 0 };
    for (const s of stats) {
      if (s.role in counts) counts[s.role as keyof typeof counts] = s.count;
    }
    return counts;
  }, [stats]);

  const totalMembers = stats.reduce((sum, s) => sum + s.count, 0);

  const refreshAll = () => { fetchMembers(); fetchStats(); fetchInvitations(); };

  const handleChangeRole = async (memberId: string, newRole: string) => {
    const member = displayData?.data.find((m) => m.id === memberId);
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
              refreshAll();
              toast.success('Role reverted');
            } catch { /* best effort */ }
          },
        },
      });
      refreshAll();
    } catch (e) {
      showErrorToast(e);
    }
  };

  const handleRemoveClick = (memberId: string) => {
    const member = displayData?.data.find((m) => m.id === memberId);
    setConfirmAction({ type: 'remove', member: { id: memberId, name: member?.name } });
  };

  const handleTransferClick = (_memberId: string) => {
    router.push('/settings?tab=danger');
  };

  const handleConfirmAction = async () => {
    if (!confirmAction) return;
    setConfirming(true);
    try {
      if (confirmAction.type === 'remove') {
        await apiClient.removeMember(confirmAction.member.id);
        toast.success('Member removed');
      }
      refreshAll();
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
      fetchInvitations();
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
        <InlineError message="Unable to load team members" detail="Check your connection and try again." onRetry={() => { setLoading(true); setFetchError(false); fetchMembers(); }} retrying={loading} />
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

      {statsError && (
        <InlineError
          message="Couldn't load team stats"
          onRetry={fetchStats}
          compact
        />
      )}

      <SectionErrorBoundary fallbackMessage="Unable to load team">
        <TeamOverview
          memberCount={totalMembers}
          seatLimit={seatLimit as number}
          roleCounts={roleCounts}
          pendingCount={invitations.length}
          lastInviteSent={lastInviteDate}
          onSeatsClick={() => router.push('/settings?tab=billing')}
          onRolesClick={(role) => { setRoleFilter(role); membersRef.current?.scrollIntoView({ behavior: 'smooth' }); }}
          onPendingClick={() => pendingRef.current?.scrollIntoView({ behavior: 'smooth' })}
        />

        {/* Solo owner empty state */}
        {totalMembers === 1 && canManage && (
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
            totalCount={displayData?.total ?? 0}
            filteredCount={displayData?.data.length ?? 0}
            isSearching={isPending && !!debouncedSearch}
          />
        </div>

        {displayData && displayData.total > 0 && (
          <p className="text-2xs text-content-secondary mb-3">
            Showing {((displayData.page - 1) * displayData.pageSize) + 1}&ndash;{Math.min(displayData.page * displayData.pageSize, displayData.total)} of {displayData.total} members
          </p>
        )}

        {/* Member list with stale-while-loading */}
        {displayData && displayData.data.length === 0 ? (
          <div className="rounded-xl border border-edge bg-surface-secondary/30 p-8 text-center">
            <p className="text-sm text-content-secondary mb-2">No members match &lsquo;{search}&rsquo;</p>
            <button
              onClick={() => { setSearch(''); setRoleFilter('all'); }}
              className="text-2xs text-accent hover:underline"
            >
              Clear filters
            </button>
          </div>
        ) : displayData ? (
          <div className={cn('transition-opacity duration-200', isPending && 'opacity-50')} aria-busy={isPending} aria-live="polite">
            <StaggerList>
              <div className="rounded-xl border border-edge divide-y divide-edge">
                {displayData.data.map((m) => (
                  <StaggerItem key={m.id}>
                    <MemberRow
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
                  </StaggerItem>
                ))}
              </div>
            </StaggerList>

            {displayData.total > displayData.pageSize && (
              <Pagination
                page={displayData.page}
                pageSize={displayData.pageSize}
                total={displayData.total}
                onPageChange={setPage}
                className="mt-4"
              />
            )}
          </div>
        ) : null}

        {/* Pending invitations */}
        {canManage && invitationsError && (
          <div className="mt-8">
            <InlineError
              message="Couldn't load invitations"
              onRetry={fetchInvitations}
              compact
            />
          </div>
        )}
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
        onInvited={refreshAll}
      />

      <ConfirmationModal
        open={!!confirmAction}
        onConfirm={handleConfirmAction}
        onCancel={() => setConfirmAction(null)}
        title="Remove member?"
        description={`${confirmAction?.member.name ?? 'This member'} will lose access to all rules and configurations.`}
        confirmLabel="Remove"
        confirmingLabel="Removing..."
        confirming={confirming}
      />
    </PageTransition>
  );
}
