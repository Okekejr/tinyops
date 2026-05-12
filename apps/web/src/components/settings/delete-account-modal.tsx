'use client';

import { useState, useRef, useEffect } from 'react';
import { UserX, Mail, Building2, Loader2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence, presets } from '@/components/ui/motion';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { toast } from 'sonner';

interface BlockingOrg {
  id: string;
  name: string;
  memberCount: number;
  ownerSince: string;
  hasAdmins: boolean;
}

interface DeleteAccountModalProps {
  open: boolean;
  onClose: () => void;
  canDelete: boolean;
  blockingOrgs: BlockingOrg[];
  onStatusChange: () => void;
  userEmail: string;
  hasActiveToken?: boolean;
}

export function DeleteAccountModal({
  open,
  onClose,
  canDelete,
  blockingOrgs,
  onStatusChange,
  userEmail,
  hasActiveToken,
}: DeleteAccountModalProps) {
  const router = useRouter();
  const [step, setStep] = useState<'blocker' | 'consequences' | 'email'>('consequences');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [sentEmail, setSentEmail] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendCount, setResendCount] = useState(0);
  const doneRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) {
      setStep(canDelete ? 'consequences' : 'blocker');
      setIsSubmitting(false);
      setSentEmail(null);
      setResendCooldown(0);
      setResendCount(0);
    } else if (hasActiveToken) {
      setStep('email');
      setSentEmail(maskEmail(userEmail));
    } else {
      setStep(canDelete ? 'consequences' : 'blocker');
    }
  }, [open, canDelete, hasActiveToken]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  useEffect(() => {
    if (step === 'email' && doneRef.current) doneRef.current.focus();
  }, [step]);

  const handleRequestDeletion = async () => {
    setIsSubmitting(true);
    try {
      const result = await apiClient.requestAccountDeletion();
      setSentEmail(result.email);
      setResendCooldown(60);
      setResendCount(0);
      setStep('email');
      onStatusChange();
    } catch (err) {
      showErrorToast(err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResend = async () => {
    if (resendCooldown > 0 || isResending) return;
    setIsResending(true);
    try {
      await apiClient.resendDeletionEmail();
      setResendCooldown(60);
      setResendCount((c) => c + 1);
      toast.success(`Confirmation email resent to ${maskEmail(userEmail)}`);
    } catch (err) {
      showErrorToast(err);
    } finally {
      setIsResending(false);
    }
  };

  const maskEmail = (email: string) => {
    const [local, domain] = email.split('@');
    if (!local || !domain) return email;
    if (local.length <= 2) return `${local}@${domain}`;
    return `${local[0]}${'*'.repeat(Math.min(local.length - 2, 5))}${local[local.length - 1]}@${domain}`;
  };

  return (
    <Dialog open={open} onClose={isSubmitting ? () => {} : onClose}>
      <DialogContent size="md">
        <div aria-live="polite" aria-atomic="true" className="sr-only">
          {step === 'blocker' && 'Cannot delete account: ownership transfer required'}
          {step === 'consequences' && 'Step 1 of 2: Review what will be deleted'}
          {step === 'email' && 'Step 2 of 2: Check your email to confirm'}
        </div>

        <AnimatePresence mode="wait">
          {step === 'blocker' && (
            <motion.div key="blocker" {...presets.stepForward}>
              <div className="flex h-10 w-10 items-center justify-center rounded-xl mb-4 bg-warning/10">
                <UserX className="h-5 w-5 text-warning" />
              </div>

              <h3 className="text-sm font-semibold text-content-primary mb-2">Cannot delete your account</h3>
              <p className="text-xs text-content-tertiary mb-4">
                You are the sole owner of {blockingOrgs.length} organization{blockingOrgs.length !== 1 ? 's' : ''}. You must resolve ownership before deleting your account.
              </p>

              <div className="space-y-2 mb-4">
                {blockingOrgs.map((org) => (
                  <div key={org.id} className="rounded-lg border border-edge p-3 hover:bg-surface-primary/50 transition-colors">
                    <div className="flex items-center gap-2 mb-1">
                      <Building2 className="h-4 w-4 text-content-tertiary" />
                      <span className="text-xs font-medium text-content-primary">{org.name}</span>
                      <span className="text-2xs text-content-tertiary">{org.memberCount} member{org.memberCount !== 1 ? 's' : ''}</span>
                    </div>
                    {org.hasAdmins ? (
                      <button
                        onClick={() => { onClose(); router.push('/settings?tab=danger'); }}
                        className="text-2xs text-accent hover:underline"
                      >
                        Transfer Ownership →
                      </button>
                    ) : org.memberCount === 1 ? (
                      <div className="text-2xs text-content-tertiary">
                        You are the only member. You can{' '}
                        <button onClick={() => { onClose(); router.push('/settings?tab=team'); }} className="text-accent hover:underline">
                          invite a team member
                        </button>
                        {' '}or{' '}
                        <button onClick={() => { onClose(); router.push('/settings?tab=danger'); }} className="text-accent hover:underline">
                          delete this organization
                        </button>
                        {' '}first.
                      </div>
                    ) : (
                      <div className="text-2xs text-content-tertiary">
                        <button onClick={() => { onClose(); router.push('/settings?tab=team'); }} className="text-accent hover:underline">
                          Promote an admin
                        </button>
                        {' '}so you can transfer ownership.
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <p className="text-2xs text-content-tertiary mb-4">
                Once all organizations are resolved, you can proceed with account deletion.
              </p>

              <div className="flex justify-end">
                <Button variant="secondary" size="sm" onClick={onClose}>Got it</Button>
              </div>
            </motion.div>
          )}

          {step === 'consequences' && (
            <motion.div key="consequences" {...presets.stepForward}>
              <div className="flex h-10 w-10 items-center justify-center rounded-xl mb-4 bg-danger/10">
                <UserX className="h-5 w-5 text-danger" />
              </div>

              <h3 className="text-sm font-semibold text-content-primary mb-2">Delete your account?</h3>
              <p className="text-xs text-content-tertiary mb-4">
                This will permanently delete your personal account and all associated data after a 30-day grace period.
              </p>

              <div className="rounded-lg border border-danger/15 bg-danger/5 p-4 mb-3">
                <p className="text-xs font-medium text-danger/80 uppercase tracking-wide mb-2">Permanently deleted after 30 days</p>
                <ul className="text-xs text-content-tertiary space-y-1 list-disc pl-4">
                  <li>User profile and avatar</li>
                  <li>All active sessions and auth tokens</li>
                  <li>Email notification preferences</li>
                  <li>Organization memberships (removed after 30-day grace period — you retain access until then)</li>
                </ul>
              </div>

              <div className="rounded-lg border border-accent/15 bg-accent/5 p-4 mb-4">
                <p className="text-xs font-medium text-accent/80 uppercase tracking-wide mb-2">Retained (not affected)</p>
                <ul className="text-xs text-content-tertiary space-y-1 list-disc pl-4">
                  <li>Organizations you belong to (data remains)</li>
                  <li>Rules and integrations you created (ownership transfers to org)</li>
                </ul>
              </div>

              <p className="text-2xs text-content-tertiary mb-4">
                This action complies with GDPR Article 17 and CCPA.
              </p>

              <div className="flex items-center justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={onClose}>
                  Cancel
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-danger hover:text-danger"
                  onClick={handleRequestDeletion}
                  disabled={isSubmitting}
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Sending...
                    </>
                  ) : (
                    'I understand, continue'
                  )}
                </Button>
              </div>
            </motion.div>
          )}

          {step === 'email' && (
            <motion.div key="email" {...presets.stepForward}>
              <div className="flex h-10 w-10 items-center justify-center rounded-xl mb-4 bg-danger/10">
                <Mail className="h-5 w-5 text-danger" />
              </div>

              <h3 className="text-sm font-semibold text-content-primary mb-2">Check your email</h3>
              <p className="text-xs text-content-tertiary mb-1">
                We sent a confirmation link to:
              </p>
              <p className="text-xs font-mono text-content-primary mb-3">{sentEmail}</p>
              <p className="text-xs text-content-tertiary mb-4">
                Click the link in the email to confirm account deletion. The link expires in 24 hours.
              </p>

              <div className="rounded-lg border border-edge bg-surface-primary p-3 mb-4">
                {resendCount < 2 ? (
                  <p className="text-2xs text-content-tertiary">
                    Didn&apos;t receive it? Check spam or{' '}
                    <button
                      onClick={handleResend}
                      disabled={resendCooldown > 0 || isResending}
                      className={resendCooldown > 0 || isResending ? 'text-content-tertiary' : 'text-accent hover:underline'}
                    >
                      {isResending ? 'sending...' : 'resend email'}
                    </button>
                    {resendCooldown > 0 && (
                      <span className="text-content-tertiary"> (available in {resendCooldown}s)</span>
                    )}
                  </p>
                ) : (
                  <p className="text-2xs text-content-tertiary">
                    Still not receiving it? Your email on file is{' '}
                    <span className="font-mono">{sentEmail ? maskEmail(sentEmail) : ''}</span>.
                    {' '}If this is incorrect,{' '}
                    <button
                      onClick={() => { onClose(); router.push('/settings?tab=profile'); }}
                      className="text-accent hover:underline"
                    >
                      update your email in Profile settings
                    </button>
                    {' '}first.
                  </p>
                )}
              </div>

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
