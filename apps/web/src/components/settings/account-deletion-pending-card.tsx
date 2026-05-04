'use client';

import { useState } from 'react';
import { Clock } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';

interface AccountDeletionPendingCardProps {
  scheduledAt: string;
  deletesAt: string;
  onCancelled: () => void;
}

export function AccountDeletionPendingCard({
  scheduledAt,
  deletesAt,
  onCancelled,
}: AccountDeletionPendingCardProps) {
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const scheduledDate = new Date(scheduledAt);
  const deletionDate = new Date(deletesAt);
  const now = new Date();
  const totalMs = deletionDate.getTime() - scheduledDate.getTime();
  const elapsedMs = now.getTime() - scheduledDate.getTime();
  const progressPercent = Math.min(100, Math.max(0, (elapsedMs / totalMs) * 100));
  const daysRemaining = Math.max(0, Math.ceil((deletionDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)));
  const formattedDeletes = deletionDate.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

  const handleCancel = async () => {
    setCancelling(true);
    try {
      await apiClient.cancelAccountDeletion();
      toast.success('Account deletion cancelled. Your account has been restored.');
      setCancelOpen(false);
      onCancelled();
    } catch (err) {
      showErrorToast(err);
    } finally {
      setCancelling(false);
    }
  };

  return (
    <>
      <div className="rounded-xl border border-warning/20 bg-warning/[0.02] p-5">
        <div className="flex items-start gap-3">
          <Clock className="h-5 w-5 text-warning shrink-0 mt-0.5 deletion-progress-fill" />
          <div className="flex-1">
            <h4 className="text-sm font-semibold text-content-primary mb-3">Account scheduled for deletion</h4>

            <div className="rounded-lg border border-edge bg-surface-primary p-3 mb-3">
              <p className="text-xs font-medium text-content-primary mb-1.5">
                Deletes in {daysRemaining} day{daysRemaining !== 1 ? 's' : ''}
              </p>
              <div
                className="relative h-2 rounded-full bg-warning/10 overflow-hidden mb-1.5"
                role="progressbar"
                aria-valuenow={Math.round(progressPercent)}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`Account deletion: ${daysRemaining} days remaining`}
              >
                <div
                  className="absolute inset-y-0 left-0 rounded-full bg-warning deletion-progress-fill"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
              <p className="text-2xs text-content-tertiary">
                Permanently deleted on {formattedDeletes}
              </p>
            </div>

            <p className="text-xs text-content-tertiary mb-3">
              You can view your data and cancel deletion until {formattedDeletes}. Write operations are restricted during the grace period.
            </p>

            <Button variant="primary" size="sm" onClick={() => setCancelOpen(true)}>
              Cancel Deletion
            </Button>
          </div>
        </div>
      </div>

      <ConfirmationModal
        open={cancelOpen}
        onConfirm={handleCancel}
        onCancel={() => setCancelOpen(false)}
        title="Cancel account deletion?"
        description={<p>Your account and all data will be preserved.</p>}
        confirmLabel="Yes, keep account"
        confirmingLabel="Restoring..."
        confirming={cancelling}
        variant="warning"
        icon={<Clock className="h-5 w-5 text-warning" />}
        subtext={null}
      />
    </>
  );
}
