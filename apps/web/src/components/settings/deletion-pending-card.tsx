'use client';

import { useState } from 'react';
import { Clock } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { cn } from '@/lib/utils';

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

  const progressColor = daysRemaining <= 3
    ? 'bg-red-500'
    : daysRemaining <= 10
      ? 'bg-amber-500'
      : 'bg-amber-400/80';

  const statusText = daysRemaining <= 3
    ? `Final ${daysRemaining} day${daysRemaining === 1 ? '' : 's'}. After ${formattedDeletes}, this cannot be undone.`
    : daysRemaining <= 10
      ? `Deletes in ${daysRemaining} days. Cancel to keep your organization.`
      : `Scheduled for deletion in ${daysRemaining} days.`;

  const statusTextClass = daysRemaining <= 3
    ? 'text-destructive font-medium'
    : daysRemaining <= 10
      ? 'text-warning'
      : 'text-content-secondary';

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
      <div className={cn(
        'rounded-xl border p-5',
        daysRemaining <= 3
          ? 'border-red-500/20 bg-red-500/[0.02]'
          : 'border-warning/20 bg-warning/[0.02]',
      )}>
        <div className="flex items-start gap-3">
          <Clock className={cn(
            'h-5 w-5 shrink-0 mt-0.5',
            daysRemaining <= 3 ? 'text-destructive' : 'text-warning',
          )} />
          <div className="flex-1">
            <h4 className="text-sm font-semibold text-content-primary mb-3">
              Organization scheduled for deletion
            </h4>

            <div className="rounded-lg border border-edge bg-surface-primary p-3 mb-3">
              <p className={cn('text-xs mb-1.5', statusTextClass)}>
                {statusText}
              </p>
              <div
                className="relative h-2 rounded-full bg-surface-tertiary overflow-hidden mb-1.5"
                role="progressbar"
                aria-valuenow={Math.round(progressPercent)}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`Organization deletion progress: ${daysRemaining} days remaining out of 30`}
              >
                <div
                  className={cn('absolute inset-y-0 left-0 rounded-full transition-all duration-500', progressColor)}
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
              <Button
                variant={daysRemaining <= 3 ? 'danger-solid' : 'primary'}
                size="sm"
                onClick={() => setCancelOpen(true)}
              >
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
