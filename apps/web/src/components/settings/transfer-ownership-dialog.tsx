'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Crown, CheckCircle2, AlertTriangle, Loader2, ArrowRight } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Avatar } from '@/components/ui/avatar';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';
import { timing } from '@/components/ui/motion';

interface Admin {
  userId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  memberSince: string | null;
}

type TransferStep =
  | { step: 'loading' }
  | { step: 'select'; admins: Admin[] }
  | { step: 'confirm'; selected: Admin }
  | { step: 'processing' }
  | { step: 'success'; newOwner: Admin }
  | { step: 'error'; message: string };

interface TransferOwnershipDialogProps {
  open: boolean;
  onClose: () => void;
  orgSlug: string;
  orgName: string;
  orgPaymentStatus?: string;
  onTransferComplete: () => void;
}

export function TransferOwnershipDialog({
  open,
  onClose,
  orgSlug,
  orgName,
  orgPaymentStatus,
  onTransferComplete,
}: TransferOwnershipDialogProps) {
  const [state, setState] = useState<TransferStep>({ step: 'loading' });
  const [direction, setDirection] = useState<1 | -1>(1);
  const [confirmInput, setConfirmInput] = useState('');
  const shouldReduceMotion = useReducedMotion();
  const router = useRouter();
  const { update: updateSession } = useSession();
  const autoCloseRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [autoCloseCountdown, setAutoCloseCountdown] = useState(6);

  useEffect(() => {
    if (!open) {
      setState({ step: 'loading' });
      setConfirmInput('');
      setDirection(1);
      setAutoCloseCountdown(6);
      if (autoCloseRef.current) clearTimeout(autoCloseRef.current);
      return;
    }
    loadAdmins();
  }, [open]);

  useEffect(() => {
    if (state.step !== 'success') return;
    const interval = setInterval(() => {
      setAutoCloseCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          handleDone();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [state.step]);

  async function loadAdmins() {
    try {
      const data = await apiClient.listAdmins();
      setState({ step: 'select', admins: data.admins });
    } catch {
      setState({ step: 'error', message: 'Unable to load admins. Please try again.' });
    }
  }

  function handleClose() {
    if (state.step === 'processing') return;
    if (state.step === 'confirm') {
      setDirection(-1);
      setState({ step: 'select', admins: adminsRef.current });
      return;
    }
    onClose();
  }

  const adminsRef = useRef<Admin[]>([]);
  useEffect(() => {
    if (state.step === 'select') adminsRef.current = state.admins;
  }, [state]);

  async function handleTransfer(selected: Admin) {
    setState({ step: 'processing' });
    try {
      await apiClient.transferOwnership(selected.userId);
      setState({ step: 'success', newOwner: selected });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Transfer failed. Please try again.';
      if (message.includes('not found') || message.includes('NOT_FOUND')) {
        toast.error('This person is no longer an admin.');
        loadAdmins();
        return;
      }
      if (message.includes('FORBIDDEN') || message.includes('Not owner')) {
        toast.error('You are no longer the owner. Refreshing...');
        setTimeout(() => router.refresh(), 2000);
        return;
      }
      setState({ step: 'error', message });
    }
  }

  function handleDone() {
    if (autoCloseRef.current) clearTimeout(autoCloseRef.current);
    onClose();
    onTransferComplete();
    updateSession?.();
    router.refresh();
  }

  const canDismiss = state.step !== 'processing';

  const stepVariants = {
    enter: (d: number) => ({
      opacity: 0,
      x: shouldReduceMotion ? 0 : d * 20,
    }),
    center: { opacity: 1, x: 0 },
    exit: (d: number) => ({
      opacity: 0,
      x: shouldReduceMotion ? 0 : d * -20,
    }),
  };

  return (
    <Dialog open={open} onClose={canDismiss ? handleClose : () => {}}>
      <DialogContent size="md" aria-labelledby="transfer-title" aria-describedby="transfer-desc">
        <AnimatePresence mode="wait" custom={direction}>
          {state.step === 'loading' && (
            <motion.div
              key="loading"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="space-y-3 py-4"
              aria-busy="true"
            >
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-12 rounded-lg bg-bg-raised animate-pulse" />
              ))}
            </motion.div>
          )}

          {state.step === 'select' && (
            <motion.div
              key="select"
              custom={direction}
              variants={stepVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={timing.spring}
            >
              <DialogHeader>
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <DialogTitle id="transfer-title">Transfer Ownership</DialogTitle>
                    <span className="flex gap-1">
                      <span className="w-2 h-2 rounded-full bg-accent" />
                      <span className="w-2 h-2 rounded-full bg-line-default" />
                    </span>
                  </div>
                  <p id="transfer-desc" className="text-xs text-content-tertiary">
                    Select the new owner of {orgName}
                  </p>
                </div>
              </DialogHeader>

              {orgPaymentStatus && orgPaymentStatus !== 'active' && (
                <div className="rounded-lg border border-status-warning/30 bg-status-warning/5 p-3 mb-4">
                  <p className="text-xs text-status-warning font-medium">
                    This organization has an outstanding payment issue. The new owner will be responsible for resolving it.
                  </p>
                </div>
              )}

              {state.admins.length === 0 ? (
                <div className="text-center py-8">
                  <p className="text-sm text-content-secondary mb-2">No admins available</p>
                  <p className="text-xs text-content-tertiary mb-4">
                    You can only transfer ownership to an admin. Promote a team member first.
                  </p>
                  <Button variant="secondary" size="sm" onClick={() => { onClose(); router.push('/settings?tab=danger'); router.push('/team'); }}>
                    Go to Team Settings
                  </Button>
                </div>
              ) : (
                <>
                  <div role="radiogroup" aria-label="Select new owner" className="space-y-2 mb-4">
                    {state.admins.map((admin) => (
                      <label
                        key={admin.userId}
                        className="flex items-center gap-3 p-3 rounded-lg cursor-pointer border border-transparent hover:bg-interactive-hover transition-colors min-h-[56px]"
                        onClick={() => {
                          setDirection(1);
                          setConfirmInput('');
                          setState({ step: 'confirm', selected: admin });
                          adminsRef.current = state.admins;
                        }}
                        role="radio"
                        aria-checked={false}
                        tabIndex={0}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setDirection(1); setConfirmInput(''); setState({ step: 'confirm', selected: admin }); adminsRef.current = state.admins; } }}
                      >
                        <Avatar name={admin.name} email={admin.email} avatarUrl={admin.avatarUrl} size="md" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-content-primary truncate">{admin.name}</p>
                          <p className="text-xs text-content-tertiary truncate">
                            {admin.email}
                            {admin.memberSince && ` · Member since ${new Date(admin.memberSince).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}`}
                          </p>
                        </div>
                        <ArrowRight className="h-4 w-4 text-content-tertiary shrink-0" />
                      </label>
                    ))}
                  </div>
                  <DialogFooter>
                    <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
                  </DialogFooter>
                </>
              )}
            </motion.div>
          )}

          {state.step === 'confirm' && (
            <motion.div
              key="confirm"
              custom={direction}
              variants={stepVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={timing.spring}
            >
              <DialogHeader>
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <DialogTitle id="transfer-title">Confirm Transfer</DialogTitle>
                    <span className="flex gap-1">
                      <span className="w-2 h-2 rounded-full bg-line-default" />
                      <span className="w-2 h-2 rounded-full bg-accent" />
                    </span>
                  </div>
                </div>
              </DialogHeader>

              <div className="rounded-lg bg-bg-raised border border-edge p-4 mb-4">
                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-content-tertiary w-16">You</span>
                    <span className="text-xs text-content-secondary">Owner</span>
                    <ArrowRight className="h-3 w-3 text-content-tertiary" />
                    <span className="text-xs text-content-secondary">Admin</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-content-tertiary w-16 truncate">{state.selected.name.split(' ')[0]}</span>
                    <span className="text-xs text-content-secondary">Admin</span>
                    <ArrowRight className="h-3 w-3 text-content-tertiary" />
                    <span className="text-xs font-medium text-content-primary flex items-center gap-1">
                      Owner
                      <motion.span
                        initial={shouldReduceMotion ? {} : { scale: 0, rotate: -15 }}
                        animate={{ scale: 1, rotate: 0 }}
                        transition={{ type: 'spring', stiffness: 200, damping: 25 }}
                      >
                        <Crown className="h-3.5 w-3.5 text-amber-400" />
                      </motion.span>
                    </span>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5 mb-4 text-xs text-content-secondary">
                <p className="flex items-center gap-2"><span className="h-1 w-1 rounded-full bg-current shrink-0" />{state.selected.name} will have full control of {orgName}</p>
                <p className="flex items-center gap-2"><span className="h-1 w-1 rounded-full bg-current shrink-0" />You will become an admin</p>
                <p className="flex items-center gap-2"><span className="h-1 w-1 rounded-full bg-current shrink-0" />All your data, rules, and history remain unchanged</p>
                <p className="flex items-center gap-2"><span className="h-1 w-1 rounded-full bg-current shrink-0" />All integrations and automations continue running normally</p>
                <p className="flex items-center gap-2"><span className="h-1 w-1 rounded-full bg-current shrink-0" />Both parties will receive email confirmation</p>
                <p className="flex items-center gap-2"><span className="h-1 w-1 rounded-full bg-current shrink-0" />You can undo this within 24 hours via email</p>
              </div>

              <div className="mb-4 space-y-2">
                <p className="text-xs text-content-secondary">
                  Type exactly as shown (case-sensitive): <span className="font-mono font-medium text-content-primary bg-surface-secondary px-1.5 py-0.5 rounded">{orgSlug}</span>
                </p>
                <p className="text-2xs text-content-tertiary" id="type-slug-instruction">
                  This is your organization&#39;s unique slug. It must match exactly, including lowercase letters.
                </p>
                <input
                  type="text"
                  value={confirmInput}
                  onChange={(e) => setConfirmInput(e.target.value.trimEnd())}
                  className="w-full rounded-lg border border-edge bg-surface-primary px-3 py-2 text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent"
                  placeholder={orgSlug}
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby="type-slug-instruction"
                  aria-invalid={confirmInput.length > 0 && confirmInput !== orgSlug}
                />
                {confirmInput.length > 0 && confirmInput !== orgSlug && confirmInput.toLowerCase() === orgSlug.slice(0, confirmInput.length).toLowerCase() && (
                  <p className="text-xs text-amber-500 mt-1.5 flex items-center gap-1">
                    <span className="shrink-0">Case mismatch</span>
                    <span className="text-content-tertiary">&mdash;</span>
                    <span>type exactly: <span className="font-mono font-medium">{orgSlug}</span></span>
                  </p>
                )}
              </div>

              <DialogFooter>
                <Button variant="ghost" size="sm" onClick={() => { setDirection(-1); setState({ step: 'select', admins: adminsRef.current }); }}>
                  Back
                </Button>
                <Button
                  variant="danger-solid"
                  size="sm"
                  disabled={confirmInput !== orgSlug}
                  onClick={() => handleTransfer(state.selected)}
                >
                  Transfer Ownership
                  <ArrowRight className="h-3.5 w-3.5 ml-1" />
                </Button>
              </DialogFooter>
            </motion.div>
          )}

          {state.step === 'processing' && (
            <motion.div
              key="processing"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="text-center py-8"
              aria-busy="true"
            >
              <Crown className="h-8 w-8 text-accent animate-pulse mx-auto mb-3" />
              <p className="text-sm font-medium text-content-primary">Transferring ownership...</p>
              <span aria-live="assertive" className="sr-only">Transfer in progress. Please wait.</span>
            </motion.div>
          )}

          {state.step === 'success' && (
            <motion.div
              key="success"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="text-center py-8"
            >
              <motion.div
                initial={shouldReduceMotion ? {} : { scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ type: 'spring', stiffness: 300, damping: 20, delay: 0.1 }}
              >
                <CheckCircle2 className="h-10 w-10 text-status-success mx-auto mb-3" />
              </motion.div>
              <p className="text-sm font-semibold text-content-primary mb-1">
                Done. {state.newOwner.name} now owns {orgName}.
              </p>
              <p className="text-xs text-content-tertiary mb-4">
                You are now an admin. You&#39;ll get an email with a 24-hour undo link, just in case.
              </p>
              <Button variant="secondary" size="sm" onClick={handleDone}>
                Done
              </Button>
              <p className="text-2xs text-content-tertiary mt-2">Closing in {autoCloseCountdown}s...</p>
            </motion.div>
          )}

          {state.step === 'error' && (
            <motion.div
              key="error"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="text-center py-8"
            >
              <AlertTriangle className="h-8 w-8 text-status-warning mx-auto mb-3" />
              <p className="text-sm font-medium text-content-primary mb-1">Transfer failed</p>
              <p className="text-xs text-content-tertiary mb-4">{state.message}</p>
              <Button variant="secondary" size="sm" onClick={loadAdmins}>
                Try Again
              </Button>
            </motion.div>
          )}
        </AnimatePresence>
      </DialogContent>
    </Dialog>
  );
}
