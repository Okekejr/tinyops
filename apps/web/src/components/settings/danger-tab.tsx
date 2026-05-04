'use client';

import { useState } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { Download, Crown, AlertTriangle, Trash2, ArrowRightLeft } from 'lucide-react';
import { toast } from 'sonner';
import { motion, AnimatePresence, presets } from '@/components/ui/motion';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { useApiCall } from '@/hooks/use-api-call';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { DeleteOrganizationModal } from './delete-organization-modal';
import { DeletionPendingCard } from './deletion-pending-card';
import { DeleteAccountModal } from './delete-account-modal';
import { AccountDeletionPendingCard } from './account-deletion-pending-card';
import type { TeamMember } from '@tinyops/shared';

export function DangerTab() {
  const { data: session } = useSession();
  const router = useRouter();
  const currentUserRole = (session as { user?: { orgRole?: string } })?.user?.orgRole ?? 'member';
  const isOwner = currentUserRole === 'owner';

  const { data: orgProfile } = useApiCall(() => apiClient.getOrgProfile());
  const { data: members } = useApiCall(() => apiClient.getTeamMembers(), { enabled: isOwner });
  const { data: deletionStatus, setData: setDeletionStatus } = useApiCall(() => apiClient.getOrgDeletionStatus());
  const { data: accountStatus, setData: setAccountStatus } = useApiCall(() => apiClient.getAccountDeletionStatus());
  const admins = (members ?? []).filter((m: TeamMember) => m.role === 'admin');

  const [transferOpen, setTransferOpen] = useState(false);
  const [selectedAdminId, setSelectedAdminId] = useState('');
  const [transferring, setTransferring] = useState(false);

  const [deleteOrgOpen, setDeleteOrgOpen] = useState(false);
  const [orgStats, setOrgStats] = useState<{
    ruleCount: number; executionCount: number; integrationCount: number; teamMemberCount: number; policyCount: number;
  } | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);
  const [deleteAccountOpen, setDeleteAccountOpen] = useState(false);

  const selectedAdmin = admins.find((a: TeamMember) => a.userId === selectedAdminId);
  const isPending = deletionStatus?.isPendingDeletion === true;
  const isAccountPending = accountStatus?.isPendingDeletion === true;

  const handleTransfer = async () => {
    if (!selectedAdminId) return;
    setTransferring(true);
    try {
      await apiClient.transferOwnership(selectedAdminId);
      toast.success(
        `Ownership transferred to ${selectedAdmin?.name ?? selectedAdmin?.email ?? 'the new owner'}. You are now an admin.`,
      );
      setTransferOpen(false);
      router.refresh();
    } catch (err) {
      showErrorToast(err);
    } finally {
      setTransferring(false);
    }
  };

  const handleDeleteOrgClick = async () => {
    setLoadingStats(true);
    try {
      const stats = await apiClient.getOrgStats();
      setOrgStats(stats);
      setDeleteOrgOpen(true);
    } catch (err) {
      showErrorToast(err);
    } finally {
      setLoadingStats(false);
    }
  };

  return (
    <div className="space-y-8 max-w-lg">
      {/* Export Data — separate from danger zone */}
      <div className="rounded-xl border border-accent/20 bg-accent/[0.02] p-5">
        <div className="flex items-start gap-3">
          <Download className="h-5 w-5 text-accent shrink-0 mt-0.5" />
          <div className="flex-1">
            <h3 className="text-sm font-semibold text-content-primary mb-1">Export Your Data</h3>
            <p className="text-xs text-content-tertiary mb-4">
              Download a copy of your data before making any changes. Includes rules, execution logs, team members, and all settings.
            </p>
            <Badge variant="default" size="sm">Coming soon</Badge>
            <p className="text-2xs text-content-tertiary mt-3">
              Need your data sooner? Contact{' '}
              <a href="mailto:hello@tinyops.cc" className="text-accent hover:underline">hello@tinyops.cc</a>
              {' '}and we will export it for you.
            </p>
          </div>
        </div>
      </div>

      {/* Danger zone separator */}
      <div className="border-t border-edge pt-2">
        <h3 className="text-sm font-semibold text-danger">Danger Zone</h3>
      </div>

      {/* Transfer Ownership — owner only */}
      {isOwner && (
        <div className="rounded-xl border border-danger/20 bg-danger/[0.02] p-5">
          <div className="flex items-start gap-3">
            <Crown className="h-5 w-5 text-danger shrink-0 mt-0.5" />
            <div className="flex-1">
              <h4 className="text-sm font-semibold text-content-primary mb-1">Transfer Ownership</h4>
              <p className="text-xs text-content-tertiary mb-3">
                Transfer this organization to another admin. You will become an admin after the transfer.
              </p>
              {admins.length > 0 ? (
                <Button
                  variant="warning"
                  size="sm"
                  onClick={() => setTransferOpen(true)}
                >
                  <ArrowRightLeft className="h-3.5 w-3.5" />
                  Transfer Ownership
                </Button>
              ) : (members ?? []).length > 1 ? (
                <p className="text-xs text-content-tertiary">
                  You need at least one admin to transfer ownership.{' '}
                  <button
                    onClick={() => router.push('/settings?tab=team')}
                    className="text-accent hover:underline"
                  >
                    Promote a team member to admin first.
                  </button>
                </p>
              ) : (
                <p className="text-xs text-content-tertiary">
                  You are the only member.{' '}
                  <button
                    onClick={() => router.push('/settings?tab=team')}
                    className="text-accent hover:underline"
                  >
                    Invite and promote an admin before transferring.
                  </button>
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Delete Organization — conditional on pending status */}
      <AnimatePresence mode="wait">
        {isPending && deletionStatus ? (
          <motion.div key="pending" {...presets.fadeIn}>
            <DeletionPendingCard
              orgName={orgProfile?.name ?? 'Organization'}
              scheduledAt={deletionStatus.scheduledAt!}
              deletesAt={deletionStatus.deletesAt!}
              isOwner={isOwner}
              onCancelled={() => setDeletionStatus({
                isPendingDeletion: false,
                scheduledAt: null,
                deletesAt: null,
                initiatedBy: null,
              })}
            />
          </motion.div>
        ) : (
          <motion.div key="active" {...presets.fadeIn}>
            <div className="rounded-xl border border-danger/20 bg-danger/[0.02] p-5">
              <div className="flex items-start gap-3">
                <Trash2 className="h-5 w-5 text-danger shrink-0 mt-0.5" />
                <div className="flex-1">
                  <h4 className="text-sm font-semibold text-content-primary mb-1">Delete Organization</h4>
                  <p className="text-xs text-content-tertiary mb-3">
                    Permanently delete this organization and all associated data after a 30-day grace period.
                  </p>
                  <p className="text-2xs text-content-tertiary mb-3">
                    A 30-day recovery window begins after confirmation.
                  </p>
                  {isOwner ? (
                    <Button
                      variant="danger-solid"
                      size="sm"
                      loading={loadingStats}
                      onClick={handleDeleteOrgClick}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete Organization
                    </Button>
                  ) : (
                    <Button variant="danger-solid" size="sm" disabled>
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete Organization
                    </Button>
                  )}
                  {!isOwner && (
                    <p className="text-2xs text-content-tertiary mt-2">
                      Only organization owners can delete the organization.
                    </p>
                  )}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Delete Account — conditional on pending status */}
      <AnimatePresence mode="wait">
        {isAccountPending && accountStatus ? (
          <motion.div key="account-pending" {...presets.fadeIn}>
            <AccountDeletionPendingCard
              scheduledAt={accountStatus.scheduledAt!}
              deletesAt={accountStatus.deletesAt!}
              onCancelled={() => setAccountStatus({
                isPendingDeletion: false,
                scheduledAt: null,
                deletesAt: null,
                canDelete: accountStatus.canDelete,
                blockingOrgs: accountStatus.blockingOrgs,
              })}
            />
          </motion.div>
        ) : (
          <motion.div key="account-active" {...presets.fadeIn}>
            <div className="rounded-xl border border-danger/20 bg-danger/[0.02] p-5">
              <div className="flex items-start gap-3">
                <AlertTriangle className="h-5 w-5 text-danger shrink-0 mt-0.5" />
                <div className="flex-1">
                  <h4 className="text-sm font-semibold text-content-primary mb-1">Delete Account</h4>
                  <p className="text-xs text-content-tertiary mb-3">
                    Permanently delete your personal account and all associated data after a 30-day grace period.
                  </p>
                  <Button
                    variant="danger-solid"
                    size="sm"
                    onClick={() => setDeleteAccountOpen(true)}
                  >
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Delete Account
                  </Button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Transfer Ownership Modal */}
      {orgProfile && (
        <ConfirmationModal
          open={transferOpen}
          onConfirm={handleTransfer}
          onCancel={() => {
            setTransferOpen(false);
            setSelectedAdminId('');
          }}
          title="Transfer ownership?"
          description={
            <div className="space-y-3">
              <p>
                Select an admin to become the new owner of <strong>{orgProfile.name}</strong>. You will become an admin after the transfer.
              </p>
              <Select
                options={admins.map((a: TeamMember) => ({
                  value: a.userId,
                  label: a.name || a.email,
                }))}
                value={selectedAdminId}
                onChange={setSelectedAdminId}
                placeholder="Select an admin..."
                size="sm"
              />
            </div>
          }
          confirmLabel="Transfer Ownership"
          confirmingLabel="Transferring..."
          confirming={transferring}
          variant="warning"
          icon={<Crown className="h-5 w-5 text-warning" />}
          confirmIcon={ArrowRightLeft}
          subtext={null}
          typeToConfirm={orgProfile.slug}
        />
      )}

      {/* Delete Organization Modal */}
      {orgProfile && (
        <DeleteOrganizationModal
          open={deleteOrgOpen}
          onClose={() => setDeleteOrgOpen(false)}
          orgName={orgProfile.name}
          orgSlug={orgProfile.slug}
          stats={orgStats}
          onDeleted={(deletesAt) => {
            setDeleteOrgOpen(false);
            setDeletionStatus({
              isPendingDeletion: true,
              scheduledAt: new Date().toISOString(),
              deletesAt,
              initiatedBy: null,
            });
          }}
        />
      )}

      {/* Delete Account Modal */}
      <DeleteAccountModal
        open={deleteAccountOpen}
        onClose={() => setDeleteAccountOpen(false)}
        canDelete={accountStatus?.canDelete ?? true}
        blockingOrgs={accountStatus?.blockingOrgs ?? []}
        onEmailSent={() => setDeleteAccountOpen(false)}
      />
    </div>
  );
}
