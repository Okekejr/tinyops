'use client';

import { useEffect, useState, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { apiClient } from '@/lib/api-client';
import { PLAN_LIMITS } from '@tinyops/shared';

export function DowngradeModal() {
  const { billingStatus } = useBillingStatus();
  const [open, setOpen] = useState(false);
  const modalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (billingStatus?.paymentStatus === 'unpaid' && !billingStatus?.downgradeNotifiedAt) {
      setOpen(true);
    }
  }, [billingStatus?.paymentStatus, billingStatus?.downgradeNotifiedAt]);

  const previousFocusRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (open) {
      previousFocusRef.current = document.activeElement as HTMLElement;
      modalRef.current?.focus();
    } else if (previousFocusRef.current) {
      previousFocusRef.current.focus();
    }
  }, [open]);

  const handleDismiss = useCallback(async () => {
    setOpen(false);
    try { await apiClient.markDowngradeNotified(); } catch { /* non-critical */ }
  }, []);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleDismiss();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, handleDismiss]);

  const handleReactivate = async () => {
    setOpen(false);
    try {
      await apiClient.markDowngradeNotified();
      const priceId = process.env.NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID;
      if (priceId) {
        const { url } = await apiClient.createCheckoutSession(priceId);
        window.location.href = url;
      } else {
        window.location.href = '/settings?tab=billing';
      }
    } catch {
      window.location.href = '/settings?tab=billing';
    }
  };

  if (!open || !billingStatus) return null;

  const isBillingManager = billingStatus.isBillingManager;
  const free = PLAN_LIMITS.free;

  const prevRulesLimit = billingStatus.usage.rules.limit;
  const prevExecLimit = billingStatus.usage.executionsPerDay.limit;
  const prevRepoLimit = billingStatus.usage.integrations.limit;

  const changes = [
    { label: 'Rules active', was: prevRulesLimit, now: free.maxRules },
    { label: 'Daily executions', was: prevExecLimit, now: free.maxExecutionsPerDay },
    { label: 'Integrations', was: prevRepoLimit, now: free.integrations },
  ];

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
        onClick={handleDismiss}
      >
        <motion.div
          ref={modalRef}
          tabIndex={-1}
          initial={{ scale: 0.95, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.95, opacity: 0 }}
          transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
          className="max-w-md rounded-xl border border-edge bg-surface-secondary p-8 outline-none"
          onClick={(e) => e.stopPropagation()}
        >
          <h2 className="text-lg font-semibold text-content-primary mb-2">Your plan changed</h2>
          <p className="text-sm text-content-tertiary mb-6">
            Due to a payment issue, your account is now on the Free plan. Your data is preserved.
          </p>

          <div className="space-y-2 mb-6">
            {changes.map((c) => (
              <div key={c.label} className="flex justify-between text-xs">
                <span className="text-content-tertiary">{c.label}</span>
                <div className="flex items-center gap-2">
                  {c.was !== c.now && (
                    <span className="text-content-tertiary line-through">
                      {c.was < 0 ? 'Unlimited' : c.was}
                    </span>
                  )}
                  <span className="text-content-secondary font-medium">
                    {c.now < 0 ? 'Unlimited' : c.now}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <p className="text-2xs text-content-tertiary mb-6">
            Paused rules and repos will reactivate automatically when you upgrade.
          </p>

          <div className="flex items-center gap-3">
            {isBillingManager ? (
              <>
                <Button onClick={handleReactivate} className="flex-1">Reactivate</Button>
                <Button variant="ghost" onClick={handleDismiss} className="flex-1">Continue on Free</Button>
              </>
            ) : (
              <Button onClick={handleDismiss} className="flex-1">Understood</Button>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
