'use client';

import { useState, useRef } from 'react';
import { Check, RotateCcw, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { InlineError } from '@/components/ui/inline-error';
import { apiClient } from '@/lib/api-client';
import { formatRelative } from '@/lib/format-time';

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
  const [rollbackResult, setRollbackResult] = useState<
    | { status: 'success'; url: string }
    | { status: 'failed'; error: string }
    | null
  >(null);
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
        setConfirming(false);
        setRollbackResult({ status: 'success', url: result.data.url });
        onRollbackComplete?.();
      } else {
        setConfirming(false);
        const error = result.error ?? 'Rollback failed';
        const message = error.includes('token')
          ? 'Vercel token may have expired. Reconnect in Integrations settings.'
          : error.includes('recently')
            ? error
            : `${error}. You can try again, or rollback manually in Vercel.`;
        setRollbackResult({ status: 'failed', error: message });
      }
    } catch (err) {
      setConfirming(false);
      const message = err instanceof Error ? err.message : 'Rollback failed unexpectedly.';
      setRollbackResult({ status: 'failed', error: message });
    }
  };

  const handleClose = () => {
    setOpen(false);
    setRollbackResult(null);
    triggerRef.current?.focus();
  };

  const handleRetry = () => {
    setRollbackResult(null);
    handleConfirm();
  };

  const currentLabel = latestDeploy
    ? `${latestDeploy.commitMessage ?? 'Current deployment'} (${latestDeploy.commitSha?.slice(0, 7) ?? '???'}) deployed ${formatRelative(latestDeploy.createdAt)}`
    : 'Current deployment';

  const targetLabel = previousDeploy
    ? `${previousDeploy.commitMessage ?? 'Previous deployment'} (${previousDeploy.commitSha?.slice(0, 7) ?? '???'}) deployed ${formatRelative(previousDeploy.createdAt)}`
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
        onConfirm={rollbackResult ? handleClose : handleConfirm}
        onCancel={confirming ? () => {} : handleClose}
        title={
          rollbackResult?.status === 'success'
            ? 'Rollback complete'
            : rollbackResult?.status === 'failed'
              ? 'Rollback failed'
              : 'Redeploy previous version?'
        }
        description={
          rollbackResult?.status === 'success' ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-status-success">
                <Check className="h-4 w-4" />
                <span className="text-xs font-medium">Previous version is now rebuilding</span>
              </div>
              <p className="text-xs text-content-tertiary">
                Rebuild takes ~2-3 minutes. Now running: {rollbackResult.url}
              </p>
            </div>
          ) : rollbackResult?.status === 'failed' ? (
            <div className="space-y-3">
              <InlineError
                message={rollbackResult.error}
                onRetry={handleRetry}
                compact
                visible
              />
              <a
                href="/settings/integrations"
                className="text-xs text-primary hover:underline inline-flex items-center gap-1"
              >
                Check integrations settings
              </a>
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-xs text-content-secondary">
                <span className="font-medium">Current:</span> {currentLabel}
              </p>
              <p className="text-xs text-content-secondary">
                <span className="font-medium">Rolling back to:</span> {targetLabel}
              </p>
              <p className="text-xs text-content-tertiary mt-3">
                This promotes the previous deployment. Your current code is not deleted — you can redeploy it by pushing to main.
              </p>
              <p className="text-xs text-content-tertiary">Rebuild takes ~2-3 minutes.</p>
            </div>
          )
        }
        confirmLabel={rollbackResult ? 'Done' : 'Redeploy Previous Version'}
        confirmingLabel="Rolling back..."
        confirming={confirming}
        variant="warning"
        confirmIcon={rollbackResult?.status === 'success' ? Check : RotateCcw}
        subtext={null}
      />
    </>
  );
}
