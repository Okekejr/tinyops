'use client';

import { useState, useRef } from 'react';
import { RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { apiClient } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/format-relative-time';

interface RollbackButtonProps {
  project: string | null;
  vercelConnected: boolean;
  canManage: boolean;
  latestDeploy?: {
    uid: string;
    url: string;
    state: string;
    createdAt: string;
    commitSha?: string | null;
    commitMessage?: string;
    commitAuthor?: string;
  } | null;
  previousDeploy?: {
    uid: string;
    url: string;
    createdAt: string;
    commitSha?: string | null;
    commitMessage?: string;
  } | null;
  onRollbackComplete?: () => void;
}

export function RollbackButton({
  project,
  vercelConnected,
  canManage,
  latestDeploy,
  previousDeploy,
  onRollbackComplete,
}: RollbackButtonProps) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const disabled = !vercelConnected || !canManage || !project;
  const tooltip = !vercelConnected
    ? 'Connect Vercel to enable rollback'
    : !canManage
      ? 'Admin or owner role required'
      : !project
        ? 'Configure Vercel project in settings'
        : undefined;

  const handleConfirm = async () => {
    if (!project) return;
    setConfirming(true);
    try {
      const result = await apiClient.triggerRollback(project);
      if (result.success && result.data) {
        toast.success(`Rollback initiated. Rebuilding previous version: ${result.data.url}`);
        onRollbackComplete?.();
      } else {
        const error = result.error ?? 'Rollback failed';
        if (error.includes('recently')) {
          toast.error(error);
        } else if (error.includes('token')) {
          toast.error(`Rollback failed: Vercel token may have expired. Reconnect in Integrations settings.`);
        } else {
          toast.error(`Rollback failed: ${error}. You can try again, or rollback manually in Vercel.`);
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Rollback failed. Try again, or rollback manually in Vercel.';
      toast.error(message);
    } finally {
      setConfirming(false);
      setOpen(false);
      triggerRef.current?.focus();
    }
  };

  const currentLabel = latestDeploy
    ? `${latestDeploy.commitMessage ?? 'Current deployment'} (${latestDeploy.commitSha?.slice(0, 7) ?? '???'}) deployed ${formatRelativeTime(latestDeploy.createdAt)}`
    : 'Current deployment';

  const targetLabel = previousDeploy
    ? `${previousDeploy.commitMessage ?? 'Previous deployment'} (${previousDeploy.commitSha?.slice(0, 7) ?? '???'}) deployed ${formatRelativeTime(previousDeploy.createdAt)}`
    : 'Previous deployment';

  return (
    <>
      <div title={tooltip}>
        <Button
          ref={triggerRef}
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={() => setOpen(true)}
          aria-label={project ? `Redeploy previous version for ${project}` : 'Rollback'}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Rollback
        </Button>
      </div>

      <ConfirmationModal
        open={open}
        onConfirm={handleConfirm}
        onCancel={() => {
          if (!confirming) {
            setOpen(false);
            triggerRef.current?.focus();
          }
        }}
        title="Redeploy previous version?"
        description={
          <div className="space-y-2">
            <p className="text-xs text-content-secondary"><span className="font-medium">Current:</span> {currentLabel}</p>
            <p className="text-xs text-content-secondary"><span className="font-medium">Rolling back to:</span> {targetLabel}</p>
            <p className="text-xs text-content-tertiary mt-3">
              This promotes the previous deployment. Your current code is not deleted — you can redeploy it by pushing to main.
            </p>
            <p className="text-xs text-content-tertiary">Rebuild takes ~2-3 minutes.</p>
          </div>
        }
        confirmLabel="Redeploy Previous Version"
        confirmingLabel="Rolling back..."
        confirming={confirming}
        variant="warning"
        confirmIcon={RotateCcw}
        subtext={null}
      />
    </>
  );
}
