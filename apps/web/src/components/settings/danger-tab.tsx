'use client';

import { useState, useEffect } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { Crown, AlertTriangle, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { motion, AnimatePresence, presets } from '@/components/ui/motion';
import { Button } from '@/components/ui/button';
import { useApiCall } from '@/hooks/use-api-call';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { TransferOwnershipDialog } from './transfer-ownership-dialog';
import { ExportCard } from './export-card';
import { DeleteOrganizationModal } from './delete-organization-modal';
import { DeletionPendingCard } from './deletion-pending-card';
import { DeleteAccountModal } from './delete-account-modal';
import { AccountDeletionPendingCard } from './account-deletion-pending-card';

interface DangerTabProps {
  initialExportId?: string | null;
}

export function DangerTab({ initialExportId }: DangerTabProps) {
  const { data: session } = useSession();
  const router = useRouter();
  const currentUserRole = (session as { user?: { orgRole?: string } })?.user?.orgRole ?? 'member';
  const isOwner = currentUserRole === 'owner';
  const orgSlug = (session as { user?: { orgSlug?: string } })?.user?.orgSlug ?? '';
  const orgName = (session as { user?: { orgName?: string } })?.user?.orgName ?? 'your organization';

  const { data: orgProfile } = useApiCall(() => apiClient.getOrgProfile());
  const { data: deletionStatus, setData: setDeletionStatus, loading: deletionStatusLoading, error: deletionStatusError, retry: retryDeletionStatus } = useApiCall(() => apiClient.getOrgDeletionStatus());
  const { data: accountStatus, setData: setAccountStatus, loading: accountStatusLoading, error: accountStatusError, retry: retryAccountStatus } = useApiCall(() => apiClient.getAccountDeletionStatus());

  const [transferOpen, setTransferOpen] = useState(false);
  const [adminCount, setAdminCount] = useState<number | null>(null);
  const [adminFetchError, setAdminFetchError] = useState(false);

  const [deleteOrgOpen, setDeleteOrgOpen] = useState(false);
  const [orgStats, setOrgStats] = useState<{
    ruleCount: number; executionCount: number; integrationCount: number; teamMemberCount: number; policyCount: number;
  } | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);
  const [deleteAccountOpen, setDeleteAccountOpen] = useState(false);

  const isPending = deletionStatus?.isPendingDeletion === true;
  const isAccountPending = accountStatus?.isPendingDeletion === true;

  useEffect(() => {
    if (!isOwner) return;
    apiClient.listAdmins()
      .then((data) => { setAdminCount(data.admins.length); setAdminFetchError(false); })
      .catch(() => setAdminFetchError(true));
  }, [isOwner]);

  function handleTransferComplete() {
    router.refresh();
  }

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
      <ExportCard userRole={currentUserRole} initialExportId={initialExportId} />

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
              {adminCount === null && !adminFetchError ? (
                <div className="w-32 h-8 rounded bg-bg-raised animate-pulse" />
              ) : (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => setTransferOpen(true)}
                  disabled={adminCount === 0 || adminFetchError}
                  title={adminCount === 0 ? 'Promote a team member to admin first' : adminFetchError ? 'Unable to load admins. Please refresh.' : undefined}
                >
                  Transfer Ownership
                </Button>
              )}
              <p className="text-2xs text-content-tertiary mt-2">
                You can undo this within 24 hours. After that, only the new owner can transfer back.
              </p>
            </div>
          </div>
          <TransferOwnershipDialog
            open={transferOpen}
            onClose={() => setTransferOpen(false)}
            orgSlug={orgProfile?.slug ?? orgSlug}
            orgName={orgProfile?.name ?? orgName}
            onTransferComplete={handleTransferComplete}
          />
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
                    deletionStatusError ? (
                      <Button variant="danger" size="sm" onClick={retryDeletionStatus}>
                        Unable to load status. Retry
                      </Button>
                    ) : (
                      <Button
                        variant="danger-solid"
                        size="sm"
                        loading={loadingStats || deletionStatusLoading}
                        disabled={deletionStatusLoading}
                        aria-busy={deletionStatusLoading}
                        onClick={handleDeleteOrgClick}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete Organization
                      </Button>
                    )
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
                hasActiveToken: false,
                tokenExpiresAt: null,
              })}
            />
          </motion.div>
        ) : accountStatus?.hasActiveToken && !isAccountPending ? (
          <motion.div key="account-awaiting" {...presets.fadeIn}>
            <AwaitingConfirmationCard
              tokenExpiresAt={accountStatus.tokenExpiresAt}
              onResend={async () => {
                await apiClient.resendDeletionEmail();
                toast.success('Confirmation email resent');
                await retryAccountStatus();
              }}
              onCancel={async () => {
                await apiClient.cancelAccountDeletion();
                await retryAccountStatus();
                toast.success('Deletion request cancelled');
              }}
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
                  {accountStatusError ? (
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={retryAccountStatus}
                    >
                      Unable to load status. Retry
                    </Button>
                  ) : (
                    <Button
                      variant="danger-solid"
                      size="sm"
                      onClick={() => setDeleteAccountOpen(true)}
                      disabled={accountStatusLoading}
                      loading={accountStatusLoading}
                      aria-busy={accountStatusLoading}
                    >
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Delete Account
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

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
        canDelete={accountStatus?.canDelete ?? false}
        blockingOrgs={accountStatus?.blockingOrgs ?? []}
        onStatusChange={() => { setDeleteAccountOpen(false); void retryAccountStatus(); }}
        userEmail={(session as { user?: { email?: string } })?.user?.email ?? ''}
        hasActiveToken={accountStatus?.hasActiveToken}
      />
    </div>
  );
}

function AwaitingConfirmationCard({
  tokenExpiresAt,
  onResend,
  onCancel,
}: {
  tokenExpiresAt: string | null;
  onResend: () => Promise<void>;
  onCancel: () => Promise<void>;
}) {
  const [resending, setResending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown(c => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const handleResend = async () => {
    if (cooldown > 0 || resending) return;
    setResending(true);
    try {
      await onResend();
      setCooldown(60);
    } catch (err) {
      showErrorToast(err);
    } finally {
      setResending(false);
    }
  };

  const handleCancel = async () => {
    setCancelling(true);
    try {
      await onCancel();
    } catch (err) {
      showErrorToast(err);
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="rounded-lg border border-warning/30 bg-warning/5 p-4">
      <p className="text-sm font-medium text-content-primary">Confirm your deletion request</p>
      <p className="mt-1 text-xs text-content-secondary">
        We sent a confirmation link to your email. Click it to start the 30-day grace period.
      </p>
      <div className="mt-3 flex items-center gap-3">
        <button
          onClick={handleResend}
          disabled={cooldown > 0 || resending}
          className="text-xs text-accent hover:text-accent-muted transition-colors disabled:opacity-50"
        >
          {resending ? 'Sending...' : cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend confirmation email'}
        </button>
        <span className="text-content-quaternary">|</span>
        <button
          onClick={handleCancel}
          disabled={cancelling}
          className="text-xs text-content-tertiary hover:text-danger transition-colors disabled:opacity-50"
        >
          {cancelling ? 'Cancelling...' : 'Cancel request'}
        </button>
      </div>
      {tokenExpiresAt && (
        <p className="mt-2 text-2xs text-content-tertiary">
          Link expires {new Date(tokenExpiresAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
        </p>
      )}
    </div>
  );
}
