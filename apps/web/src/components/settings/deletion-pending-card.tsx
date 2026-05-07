'use client';

import { useState } from 'react';
import { Clock } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';

interface DeletionPendingCardProps {
  orgName: string;
  scheduledAt: string;
  deletesAt: string;
  isOwner: boolean;
  onCancelled: () => void;
}

export function DeletionPendingCard({
  orgName,
  scheduledAt,
  deletesAt,
  isOwner,
  onCancelled,
}: DeletionPendingCardProps) {
  const router = useRouter();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const scheduledDate = new Date(scheduledAt);
  const deletionDate = new Date(deletesAt);
  const now = new Date();
  const totalMs = deletionDate.getTime() - scheduledDate.getTime();
  const elapsedMs = now.getTime() - scheduledDate.getTime();
  const progressPercent = Math.min(100, Math.max(0, (elapsedMs / totalMs) * 100));
  const daysRemaining = Math.max(0, Math.ceil((deletionDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)));

  const formattedScheduled = scheduledDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const formattedDeletes = deletionDate.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

  const handleCancel = async () => {
    setCancelling(true);
    try {
      await apiClient.cancelOrgDeletion();
      toast.success('Organization deletion cancelled. Your Pro subscription was cancelled during the deletion process.', {
        action: {
          label: 'Reactivate subscription',
          onClick: () => router.push('/settings?tab=billing'),
        },
        duration: 8000,
      });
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
            <h4 className="text-sm font-semibold text-content-primary mb-3">
              Organization scheduled for deletion
            </h4>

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
                aria-label={`Deletion grace period: ${daysRemaining} days remaining`}
              >
                <div
                  className="absolute inset-y-0 left-0 rounded-full bg-warning deletion-progress-fill"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
              <p className="text-2xs text-content-tertiary">
                Scheduled: {formattedScheduled} &middot; Deletes: {formattedDeletes}
              </p>
            </div>

            <p className="text-xs text-content-tertiary mb-3">
              All data will be permanently destroyed after {formattedDeletes}. Until then, your organization remains accessible. Your subscription has been cancelled, so free plan limits apply.
            </p>

            {isOwner && (
              <Button variant="primary" size="sm" onClick={() => setCancelOpen(true)}>
                Cancel Deletion
              </Button>
            )}

            <p className="text-2xs text-content-tertiary mt-3">
              Subscription cancelled. Team members will be notified via email.
            </p>
          </div>
        </div>
      </div>

      <ConfirmationModal
        open={cancelOpen}
        onConfirm={handleCancel}
        onCancel={() => setCancelOpen(false)}
        title="Cancel organization deletion?"
        description={
          <p>
            &ldquo;{orgName}&rdquo; will be restored to its normal state. Your subscription will need to be reactivated separately.
          </p>
        }
        confirmLabel="Yes, keep organization"
        confirmingLabel="Restoring..."
        confirming={cancelling}
        variant="warning"
        icon={<Clock className="h-5 w-5 text-warning" />}
        subtext={null}
      />
    </>
  );
}
