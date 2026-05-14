'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';
import { formatErrorForUser } from '@/lib/format-error';
import { cn } from '@/lib/utils';
import { validateEmail } from '@/lib/validators';

interface InviteModalProps {
  open: boolean;
  onClose: () => void;
  onInvited?: () => void;
}

const roleOptions = [
  {
    value: 'admin',
    label: 'Admin',
    description: 'Create, edit, and delete all rules. Approve changes. Manage team and organization. Export audit log. Cannot manage billing.',
  },
  {
    value: 'member',
    label: 'Member',
    description: 'Create and edit own rules. View audit log. Cannot edit others\' rules, manage the team, or approve requests.',
  },
];

export function InviteModal({ open, onClose, onInvited }: InviteModalProps) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('member');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, onClose]);

  const isValidEmail = validateEmail(email);

  const handleSubmit = async () => {
    if (!isValidEmail) {
      setError('Invalid email address');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      await apiClient.sendInvitation(email, role);
      toast.success(`Invitation sent to ${email}`);
      setEmail('');
      setRole('member');
      onInvited?.();
      onClose();
    } catch (e) {
      setError(formatErrorForUser(e));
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
              aria-label="Invite team member"
            >
              <div className="flex items-center justify-between mb-5">
                <h3 className="text-base font-semibold text-content-primary">Invite Team Member</h3>
                <button onClick={onClose} className="text-content-tertiary hover:text-content-secondary transition-colors">
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-content-secondary">Email address</label>
                  <input
                    type="email"
                    id="invite-email"
                    value={email}
                    onChange={(e) => { setEmail(e.target.value); setError(''); }}
                    placeholder="colleague@company.com"
                    className="w-full h-9 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
                    autoFocus
                    aria-describedby={error ? 'invite-email-error' : undefined}
                    aria-invalid={!!error}
                    onKeyDown={(e) => e.key === 'Enter' && handleSubmit()}
                  />
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-medium text-content-secondary">Role</label>
                  <div className="space-y-2">
                    {roleOptions.map((opt) => (
                      <label
                        key={opt.value}
                        className={cn(
                          'flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors',
                          role === opt.value
                            ? 'border-accent/40 bg-accent/[0.03]'
                            : 'border-edge hover:border-edge-secondary',
                        )}
                      >
                        <input
                          type="radio"
                          name="role"
                          value={opt.value}
                          checked={role === opt.value}
                          onChange={(e) => setRole(e.target.value)}
                          className="mt-0.5 accent-accent"
                        />
                        <div>
                          <p className="text-sm font-medium text-content-primary">{opt.label}</p>
                          <p className="text-2xs text-content-tertiary mt-0.5">{opt.description}</p>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>

                {error && (
                  <p id="invite-email-error" role="alert" className="text-xs text-danger">{error}</p>
                )}
              </div>

              <div className="flex justify-end gap-2 mt-6">
                <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
                <Button size="sm" onClick={handleSubmit} disabled={submitting || !email}>
                  {submitting ? 'Sending…' : 'Send Invitation'}
                </Button>
              </div>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}
