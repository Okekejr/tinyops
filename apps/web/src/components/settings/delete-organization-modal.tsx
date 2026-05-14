'use client';

import { useState, useRef, useEffect } from 'react';
import { ShieldX, CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { motion, AnimatePresence, presets, useReducedMotion } from '@/components/ui/motion';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';

const DELETION_REASONS = [
  { slug: 'switching', label: 'Switching to another tool' },
  { slug: 'too-expensive', label: 'Too expensive' },
  { slug: 'missing-features', label: 'Missing features I need' },
  { slug: 'project-ended', label: 'Project ended / no longer needed' },
  { slug: 'other', label: 'Other' },
];

interface DeleteOrganizationModalProps {
  open: boolean;
  onClose: () => void;
  orgName: string;
  orgSlug: string;
  stats: {
    ruleCount: number;
    executionCount: number;
    integrationCount: number;
    teamMemberCount: number;
    policyCount: number;
  } | null;
  onDeleted: (deletesAt: string) => void;
}

export function DeleteOrganizationModal({
  open,
  onClose,
  orgName,
  orgSlug,
  stats,
  onDeleted,
}: DeleteOrganizationModalProps) {
  const [step, setStep] = useState<'consequences' | 'confirm' | 'processing' | 'success'>('consequences');
  const [confirmInput, setConfirmInput] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedReasons, setSelectedReasons] = useState<string[]>([]);
  const [deletionDate, setDeletionDate] = useState<string | null>(null);
  const [processingStatus, setProcessingStatus] = useState<'loading' | 'failed'>('loading');
  const [retryCount, setRetryCount] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const shouldReduceMotion = useReducedMotion();

  useEffect(() => {
    if (!open) {
      setStep('consequences');
      setConfirmInput('');
      setSelectedReasons([]);
      setDeletionDate(null);
      setIsSubmitting(false);
      setProcessingStatus('loading');
      setRetryCount(0);
    }
  }, [open]);

  useEffect(() => {
    if (step === 'confirm' && inputRef.current) {
      inputRef.current.focus();
    } else if (step === 'success' && doneRef.current) {
      doneRef.current.focus();
    }
  }, [step]);

  const inputMatches = confirmInput.toLowerCase() === orgSlug.toLowerCase();

  const performDeletion = async () => {
    setProcessingStatus('loading');
    try {
      const reason = selectedReasons[0];
      const result = await apiClient.initiateOrgDeletion(
        orgSlug,
        reason ? { slug: reason } : undefined,
      );
      const date = new Date(result.deletesAt).toLocaleDateString('en-US', {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      });
      setDeletionDate(date);
      setStep('success');
      onDeleted(result.deletesAt);
    } catch {
      setProcessingStatus('failed');
    }
  };

  const handleDelete = async () => {
    if (!inputMatches || isSubmitting) return;
    setIsSubmitting(true);
    setStep('processing');
    await performDeletion();
    setIsSubmitting(false);
  };

  const handleRetry = async () => {
    setRetryCount((c) => c + 1);
    setIsSubmitting(true);
    await performDeletion();
    setIsSubmitting(false);
  };

  const toggleReason = (slug: string) => {
    setSelectedReasons((prev) =>
      prev.includes(slug) ? prev.filter((r) => r !== slug) : [...prev, slug],
    );
  };

  const hasData = stats && (stats.ruleCount > 0 || stats.executionCount > 0 || stats.integrationCount > 0 || stats.teamMemberCount > 0 || stats.policyCount > 0);

  return (
    <Dialog open={open} onClose={isSubmitting ? () => {} : onClose}>
      <DialogContent size="md">
        <div aria-live="polite" aria-atomic="true" className="sr-only">
          {step === 'consequences' && 'Step 1 of 4: Review consequences'}
          {step === 'confirm' && 'Step 2 of 4: Type organization name to confirm'}
          {step === 'processing' && 'Step 3 of 4: Scheduling deletion'}
          {step === 'success' && 'Step 4 of 4: Deletion scheduled successfully'}
        </div>

        <AnimatePresence mode="wait">
          {step === 'consequences' && (
            <motion.div key="consequences" {...presets.stepForward}>
              <div className="flex h-10 w-10 items-center justify-center rounded-xl mb-4 bg-danger/10">
                <ShieldX className="h-5 w-5 text-danger" />
              </div>

              <h3 className="text-sm font-semibold text-content-primary mb-2">
                Delete &ldquo;{orgName}&rdquo;?
              </h3>
              <p className="text-xs text-content-tertiary mb-4">
                This action begins a 30-day deletion process. After the grace period, ALL data is permanently destroyed.
              </p>

              <div className="rounded-lg border border-danger/15 bg-danger/5 p-4 mb-3">
                <p className="text-xs font-medium text-danger/80 uppercase tracking-wide mb-2">What happens immediately</p>
                <ul className="text-xs text-content-tertiary space-y-1 list-disc pl-4">
                  <li>Stripe subscription cancelled (with prorated refund)</li>
                  <li>All team members will be notified via email</li>
                  <li>Organization downgraded to free plan</li>
                </ul>
              </div>

              {hasData ? (
                <div className="rounded-lg border border-edge bg-surface-primary p-4 mb-4">
                  <p className="text-xs font-medium text-content-secondary uppercase tracking-wide mb-2">What gets deleted after 30 days</p>
                  <ul className="text-xs text-content-tertiary space-y-1 list-disc pl-4">
                    {stats.ruleCount > 0 && (
                      <li>{stats.ruleCount} rule{stats.ruleCount !== 1 ? 's' : ''} and {stats.executionCount.toLocaleString()} execution record{stats.executionCount !== 1 ? 's' : ''}</li>
                    )}
                    {stats.integrationCount > 0 && (
                      <li>{stats.integrationCount} connected integration{stats.integrationCount !== 1 ? 's' : ''}</li>
                    )}
                    {stats.teamMemberCount > 0 && (
                      <li>{stats.teamMemberCount} team member association{stats.teamMemberCount !== 1 ? 's' : ''}</li>
                    )}
                    {stats.policyCount > 0 && (
                      <li>{stats.policyCount} {stats.policyCount !== 1 ? 'policies' : 'policy'}</li>
                    )}
                    <li>All credentials and API keys</li>
                    <li>Uploaded files, avatars, and data exports</li>
                    <li>Audit logs and analytics data</li>
                  </ul>
                </div>
              ) : (
                <p className="text-xs text-content-tertiary mb-4">
                  This organization has no data to delete. It will be removed permanently after 30 days.
                </p>
              )}

              <div className="flex items-center justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={onClose}>
                  Cancel
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-danger hover:text-danger"
                  onClick={() => setStep('confirm')}
                >
                  I understand, continue
                </Button>
              </div>
            </motion.div>
          )}

          {step === 'confirm' && (
            <motion.div key="confirm" {...presets.stepForward}>
              <div className="flex h-10 w-10 items-center justify-center rounded-xl mb-4 bg-danger/10">
                <ShieldX className="h-5 w-5 text-danger" />
              </div>

              <h3 className="text-sm font-semibold text-content-primary mb-2">Confirm deletion</h3>

              <div className="mb-4 space-y-2">
                <p id="type-to-confirm-instruction" className="text-xs text-content-secondary">
                  Type <span className="font-mono font-medium text-content-primary">{orgSlug}</span> to confirm
                </p>
                <input
                  ref={inputRef}
                  type="text"
                  value={confirmInput}
                  onChange={(e) => setConfirmInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && inputMatches && !isSubmitting) handleDelete();
                  }}
                  className="w-full rounded-lg border border-edge bg-surface-primary px-3 py-2.5 text-sm text-content-primary font-mono placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-danger/40 focus:border-danger/40"
                  placeholder={orgSlug}
                  aria-describedby="type-to-confirm-instruction"
                  autoComplete="off"
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="off"
                />
              </div>

              <div className="rounded-lg border border-edge bg-surface-primary p-3 mb-4">
                <p className="text-2xs text-content-tertiary mb-2">Help us improve — why are you leaving? (optional)</p>
                <div className="space-y-1.5">
                  {DELETION_REASONS.map((reason) => (
                    <label key={reason.slug} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedReasons.includes(reason.slug)}
                        onChange={() => toggleReason(reason.slug)}
                        className="h-3.5 w-3.5 rounded border-edge text-accent focus:ring-accent/40"
                      />
                      <span className="text-2xs text-content-tertiary">{reason.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={onClose} disabled={isSubmitting}>
                  Cancel
                </Button>
                <Button
                  variant="danger-solid"
                  size="sm"
                  onClick={handleDelete}
                  disabled={!inputMatches || isSubmitting}
                  aria-busy={isSubmitting}
                  className="transition-opacity duration-150"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Deleting...
                    </>
                  ) : (
                    'Delete Organization'
                  )}
                </Button>
              </div>
            </motion.div>
          )}

          {step === 'processing' && (
            <motion.div key="processing" {...presets.stepForward}>
              <div className="space-y-4 py-6">
                <div className="flex items-center gap-3">
                  {processingStatus === 'loading' && <Loader2 className="h-5 w-5 text-accent animate-spin" />}
                  {processingStatus === 'failed' && <XCircle className="h-5 w-5 text-destructive" />}
                  <p className="text-sm text-content-primary">
                    {processingStatus === 'loading' && 'Scheduling deletion...'}
                    {processingStatus === 'failed' && 'Something went wrong'}
                  </p>
                </div>
                {processingStatus === 'failed' && (
                  <div className="space-y-3 pl-8">
                    <p className="text-sm text-content-secondary">
                      We couldn&apos;t complete the deletion request. Your organization was not modified.
                    </p>
                    <div className="flex gap-2">
                      <Button variant="danger" size="sm" onClick={handleRetry}>
                        Try again
                      </Button>
                      <Button variant="ghost" size="sm" onClick={onClose}>
                        Close
                      </Button>
                    </div>
                    {retryCount >= 2 && (
                      <p className="text-xs text-content-tertiary">
                        If this persists, <a href="/support" className="underline">contact support</a>.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {step === 'success' && (
            <motion.div key="success" {...presets.stepForward}>
              <motion.div
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ type: 'spring', bounce: 0.2, duration: 0.4 }}
                className="flex h-10 w-10 items-center justify-center rounded-xl mb-4 bg-accent/10"
              >
                <CheckCircle2 className="h-5 w-5 text-accent" />
              </motion.div>

              <h3 className="text-sm font-semibold text-content-primary mb-2">Deletion scheduled</h3>
              <p className="text-xs text-content-tertiary mb-4">
                &ldquo;{orgName}&rdquo; will be permanently deleted on {deletionDate}.
              </p>

              <motion.div
                initial="hidden"
                animate="visible"
                variants={{
                  hidden: {},
                  visible: {
                    transition: shouldReduceMotion
                      ? {}
                      : { staggerChildren: 0.12, delayChildren: 0.1 },
                  },
                }}
                className="space-y-2 mb-4"
              >
                {[
                  'Your subscription has been cancelled',
                  ...(stats && stats.teamMemberCount > 1 ? ['Team members will be notified via email'] : []),
                  `You can cancel deletion any time before ${deletionDate}`,
                ].map((stepText, i) => (
                  <motion.p
                    key={i}
                    variants={shouldReduceMotion
                      ? { hidden: { opacity: 1 }, visible: { opacity: 1 } }
                      : { hidden: { opacity: 0, x: -8 }, visible: { opacity: 1, x: 0 } }
                    }
                    className="text-xs text-content-tertiary"
                  >
                    <span className="text-accent font-semibold">{i + 1}.</span> {stepText}
                  </motion.p>
                ))}
              </motion.div>

              <p className="text-xs text-content-secondary mb-4">Your personal account is unaffected.</p>

              <div className="flex justify-end">
                <Button ref={doneRef} variant="secondary" size="sm" onClick={onClose}>
                  Done
                </Button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </DialogContent>
    </Dialog>
  );
}
