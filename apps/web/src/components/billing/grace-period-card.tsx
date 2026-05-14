'use client';

import { useState, useEffect, useRef } from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { motion } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { showErrorToast } from '@/lib/error-toast';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { apiClient } from '@/lib/api-client';
import { SUPPORT_EMAIL } from '@/lib/constants';

export function GracePeriodCard() {
  const { billingStatus } = useBillingStatus();

  const [showRecovery, setShowRecovery] = useState(false);
  const prevStatusRef = useRef<string | undefined>(undefined);
  const isInitializedRef = useRef(false);

  useEffect(() => {
    const currentStatus = billingStatus?.paymentStatus;
    if (!currentStatus) return;

    if (!isInitializedRef.current) {
      isInitializedRef.current = true;
      prevStatusRef.current = currentStatus;
      return;
    }

    if (
      prevStatusRef.current &&
      prevStatusRef.current !== 'active' &&
      currentStatus === 'active'
    ) {
      setShowRecovery(true);
      const timer = setTimeout(() => setShowRecovery(false), 8000);
      prevStatusRef.current = currentStatus;
      return () => clearTimeout(timer);
    }
    prevStatusRef.current = currentStatus;
  }, [billingStatus?.paymentStatus]);

  if (showRecovery) {
    return (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        role="status"
        aria-live="polite"
      >
        <div className="rounded-xl border border-success/20 bg-success/[0.03] p-6">
          <div className="relative flex items-center gap-3">
            <CheckCircle2 className="h-5 w-5 text-success shrink-0" />
            <p className="text-sm text-success">
              Payment issue resolved. Your subscription is fully active.
            </p>
            <button
              onClick={() => setShowRecovery(false)}
              className="absolute top-0 right-0 p-1 rounded-sm text-success/60 hover:text-success transition-colors"
              aria-label="Dismiss"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </motion.div>
    );
  }

  if (!billingStatus || billingStatus.paymentStatus === 'active') return null;
  if (!billingStatus.isBillingManager) return null;

  const { paymentStatus, paymentFailAttempts, paymentFailedAt } = billingStatus;
  const isUnpaid = paymentStatus === 'unpaid';

  const daysSinceFailure = paymentFailedAt
    ? Math.floor((Date.now() - new Date(paymentFailedAt).getTime()) / 86400000)
    : 0;

  const handleUpdate = async () => {
    try {
      if (billingStatus.hasActiveSubscription) {
        const { url } = await apiClient.createPortalSession();
        window.location.href = url;
      } else {
        window.location.href = '/settings?tab=billing';
      }
    } catch (e) {
      showErrorToast(e);
    }
  };

  return (
    <div className="rounded-xl border border-warning/20 bg-warning/[0.03] p-6">
      <div className="flex items-center gap-3 mb-4">
        <AlertTriangle className="h-5 w-5 text-warning" />
        <div>
          <p className="text-sm font-semibold text-content-primary">Payment Issue</p>
          <p className="text-xs text-content-tertiary">
            {isUnpaid
              ? 'Your plan was downgraded due to a payment issue.'
              : 'Resolves automatically when payment succeeds.'}
          </p>
        </div>
      </div>

      <div className="space-y-1.5 mb-4 text-xs">
        <div className="flex justify-between">
          <span className="text-content-tertiary">Status</span>
          <span className="text-content-secondary">
            Payment failed ({paymentFailAttempts} attempt{paymentFailAttempts !== 1 ? 's' : ''})
          </span>
        </div>
        {paymentStatus === 'past_due' && paymentFailedAt && (
          <div className="flex justify-between">
            <span className="text-content-tertiary">Failing since</span>
            <span className="text-warning font-medium">
              {new Date(paymentFailedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ({daysSinceFailure}d ago)
            </span>
          </div>
        )}
      </div>

      <div className="flex items-center gap-3">
        <Button size="sm" onClick={handleUpdate}>
          {isUnpaid ? 'Reactivate' : 'Update Payment Method'}
        </Button>
        <a
          href={`mailto:${SUPPORT_EMAIL}`}
          className="text-2xs text-content-tertiary hover:text-content-secondary transition-colors"
        >
          Contact Support
        </a>
      </div>
    </div>
  );
}
