'use client';

import { useState, useEffect } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { Crown, AlertTriangle, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { TransferOwnershipDialog } from './transfer-ownership-dialog';
import { ExportCard } from './export-card';
import { apiClient } from '@/lib/api-client';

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

  const [transferOpen, setTransferOpen] = useState(false);
  const [adminCount, setAdminCount] = useState<number | null>(null);
  const [adminFetchError, setAdminFetchError] = useState(false);

  useEffect(() => {
    if (!isOwner) return;
    apiClient.listAdmins()
      .then((data) => { setAdminCount(data.admins.length); setAdminFetchError(false); })
      .catch(() => setAdminFetchError(true));
  }, [isOwner]);

  function handleTransferComplete() {
    router.refresh();
  }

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
            orgSlug={orgSlug}
            orgName={orgName}
            onTransferComplete={handleTransferComplete}
          />
        </div>
      )}

      {/* Delete Organization */}
      <div className="rounded-xl border border-danger/20 bg-danger/[0.02] p-5">
        <div className="flex items-start gap-3">
          <Trash2 className="h-5 w-5 text-danger shrink-0 mt-0.5" />
          <div className="flex-1">
            <div className="flex items-center gap-2 mb-1">
              <h4 className="text-sm font-semibold text-content-primary">Delete Organization</h4>
              <Badge variant="default" size="sm">Coming soon</Badge>
            </div>
            <p className="text-xs text-content-tertiary mb-3">This will permanently delete:</p>
            <ul className="text-xs text-content-tertiary space-y-1 mb-3 list-disc pl-4">
              <li>All rules and execution history</li>
              <li>All integrations and configurations</li>
              <li>All team member access</li>
              <li>Your Stripe subscription will be cancelled automatically</li>
            </ul>
            <p className="text-xs text-content-secondary mb-3">Your personal account will NOT be deleted.</p>
            <p className="text-2xs text-content-tertiary">
              Need to delete your organization now? Contact{' '}
              <a href="mailto:hello@tinyops.cc" className="text-accent hover:underline">hello@tinyops.cc</a>
            </p>
          </div>
        </div>
      </div>

      {/* Delete Account */}
      <div className="rounded-xl border border-danger/20 bg-danger/[0.02] p-5">
        <div className="flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 text-danger shrink-0 mt-0.5" />
          <div className="flex-1">
            <div className="flex items-center gap-2 mb-1">
              <h4 className="text-sm font-semibold text-content-primary">Delete Account</h4>
              <Badge variant="default" size="sm">Coming soon</Badge>
            </div>
            <p className="text-xs text-content-tertiary mb-3">
              Permanently delete your personal account and all associated data. This cannot be undone.
            </p>
            {isOwner && (
              <div className="rounded-lg border border-warning/30 bg-warning/5 p-3 mb-3">
                <p className="text-xs text-warning font-medium">You must transfer ownership before deleting your account.</p>
                <p className="text-2xs text-warning/80 mt-1">
                  Use the Transfer Ownership option above to transfer before deleting.
                </p>
              </div>
            )}
            <p className="text-2xs text-content-tertiary">
              Need to delete your account now? Contact{' '}
              <a href="mailto:hello@tinyops.cc" className="text-accent hover:underline">hello@tinyops.cc</a>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
