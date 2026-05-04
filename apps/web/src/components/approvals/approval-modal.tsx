'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Shield, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';

interface ApprovalModalProps {
  open: boolean;
  onClose: () => void;
  ruleId: string;
  ruleName: string;
  actionType: string;
}

export function ApprovalModal({ open, onClose, ruleId, ruleName, actionType }: ApprovalModalProps) {
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async () => {
    setSubmitting(true);
    try {
      await apiClient.requestApproval(ruleId, actionType, notes || undefined);
      toast.success('Approval request sent. Admins have been notified by email.');
      setNotes('');
      onClose();
    } catch (e) {
      showErrorToast(e);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm"
            onClick={onClose}
          />
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
              className="w-full max-w-md rounded-xl border border-edge bg-surface-primary p-6 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-label="Approval required"
            >
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-warning/10">
                    <Shield className="h-5 w-5 text-warning" />
                  </div>
                  <h3 className="text-base font-semibold text-content-primary">Approval Required</h3>
                </div>
                <button onClick={onClose} className="text-content-tertiary hover:text-content-secondary transition-colors">
                  <X className="h-4 w-4" />
                </button>
              </div>

              <p className="text-sm text-content-secondary mb-4">
                Enabling <span className="font-medium text-content-primary">{ruleName}</span> requires admin approval before it can go live.
              </p>

              <div className="space-y-3 mb-6">
                <label className="text-xs font-medium text-content-secondary">Note to approvers (optional)</label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Explain why this rule should be enabled..."
                  rows={3}
                  className="w-full px-3 py-2 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all resize-none"
                />
              </div>

              <div className="flex justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
                <Button size="sm" onClick={handleSubmit} disabled={submitting}>
                  {submitting ? 'Requesting…' : 'Request Approval'}
                </Button>
              </div>
              <p className="text-2xs text-content-tertiary mt-3 text-center">
                Reviewers have 72 hours to respond. If they don&apos;t, the request expires
                and you can submit again. No changes are made to your rule.
              </p>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}
