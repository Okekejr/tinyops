'use client';

import { useRef, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CreditCard, AlertTriangle, Check, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { apiClient } from '@/lib/api-client';
import { SUPPORT_EMAIL } from '@/lib/constants';

const DISMISS_KEY_PREFIX = 'tinyops:billing:banner-dismissed:';

export function PaymentFailureBanner() {
  const { billingStatus } = useBillingStatus();
  const [showSuccess, setShowSuccess] = useState(false);
  const [localDismissed, setLocalDismissed] = useState(false);
  const prevStatusRef = useRef<string | null>(null);

  useEffect(() => {
    if (!billingStatus) return;
    const prev = prevStatusRef.current;
    prevStatusRef.current = billingStatus.paymentStatus;
    if (prev && prev !== 'active' && billingStatus.paymentStatus === 'active') {
      setShowSuccess(true);
      const timer = setTimeout(() => setShowSuccess(false), 5000);
      return () => clearTimeout(timer);
    }
  }, [billingStatus?.paymentStatus]);

  const [storageDismissed, setStorageDismissed] = useState(false);
  const dismissKey = billingStatus ? DISMISS_KEY_PREFIX + billingStatus.orgId : '';

  useEffect(() => {
    if (!dismissKey) return;
    const dismissedAt = localStorage.getItem(dismissKey);
    if (dismissedAt && Date.now() - parseInt(dismissedAt, 10) < 86400000) {
      setStorageDismissed(true);
    }
  }, [dismissKey]);

  if (!billingStatus) return null;

  const { paymentStatus, paymentFailAttempts, isBillingManager, paymentFailedAt, hasActiveSubscription } = billingStatus;

  if (showSuccess) {
    const planLabel = billingStatus.plan !== 'free'
      ? billingStatus.plan.charAt(0).toUpperCase() + billingStatus.plan.slice(1) + ' '
      : '';
    return (
      <AnimatePresence>
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          role="alert"
          aria-live="polite"
          className="border-b border-success/15 bg-success/[0.04] px-8 py-2.5"
        >
          <div className="flex items-center gap-3">
            <Check className="h-4 w-4 text-success/70 flex-shrink-0" />
            <span className="text-xs text-success/80">
              Payment successful. Your {planLabel}plan is fully restored.
            </span>
          </div>
        </motion.div>
      </AnimatePresence>
    );
  }

  if (paymentStatus === 'active') return null;

  const canDismiss = paymentStatus === 'past_due' && paymentFailAttempts <= 1;
  if ((localDismissed || storageDismissed) && canDismiss) return null;

  const handleUpdatePayment = async () => {
    try {
      if (hasActiveSubscription) {
        const { url } = await apiClient.createPortalSession();
        window.location.href = url;
      } else {
        const priceId = process.env.NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID;
        if (priceId) {
          const { url } = await apiClient.createCheckoutSession(priceId);
          window.location.href = url;
        } else {
          window.location.href = '/settings?tab=billing';
        }
      }
    } catch {
      window.location.href = '/settings?tab=billing';
    }
  };

  const handleDismiss = () => {
    localStorage.setItem(dismissKey, Date.now().toString());
    setLocalDismissed(true);
  };

  const daysSinceFailure = paymentFailedAt
    ? Math.floor((Date.now() - new Date(paymentFailedAt).getTime()) / 86400000)
    : 0;
  const isGracePeriod = paymentStatus === 'past_due' && daysSinceFailure >= 7;
  const isUnpaid = paymentStatus === 'unpaid';

  const actionContent = isBillingManager ? (
    <Button size="sm" variant={isGracePeriod || isUnpaid ? 'primary' : 'secondary'} onClick={handleUpdatePayment}>
      {isUnpaid ? 'Reactivate' : 'Update payment method'}
    </Button>
  ) : (
    <span className="text-2xs text-content-tertiary">Contact your billing admin</span>
  );

  const supportLink = (isGracePeriod || isUnpaid) ? (
    <a href={`mailto:${SUPPORT_EMAIL}`} className="text-2xs text-content-tertiary hover:text-content-secondary transition-colors">
      Need help?
    </a>
  ) : null;

  if (isUnpaid) {
    return (
      <BannerShell ariaLive="assertive" className="border-b border-edge bg-surface-secondary/50 px-8 py-2.5">
        <AlertTriangle className="h-4 w-4 text-content-tertiary flex-shrink-0" />
        <span className="text-xs text-content-secondary">
          Your plan was downgraded to Free due to a payment issue. Some features are now restricted.
        </span>
        <div className="ml-auto flex items-center gap-3">
          {supportLink}
          {actionContent}
        </div>
      </BannerShell>
    );
  }

  if (isGracePeriod) {
    return (
      <BannerShell ariaLive="assertive" className="border-b border-warning/30 bg-warning/[0.08] px-8 py-2.5">
        <AlertTriangle className="h-4 w-4 text-warning flex-shrink-0" />
        <span className="text-xs text-warning">
          Your plan will be downgraded if payment isn&apos;t resolved.
        </span>
        <span className="text-2xs font-mono bg-warning/10 text-warning px-2 py-0.5 rounded-md">
          Failing {daysSinceFailure}d
        </span>
        <div className="ml-auto flex items-center gap-3">
          {supportLink}
          {actionContent}
        </div>
      </BannerShell>
    );
  }

  if (paymentFailAttempts > 1) {
    return (
      <BannerShell ariaLive="polite" className="border-b border-warning/20 bg-warning/[0.06] px-8 py-2.5">
        <CreditCard className="h-4 w-4 text-warning/80 flex-shrink-0" />
        <span className="text-xs text-warning/80">
          Payment failed. Update your payment method to avoid a plan downgrade.
        </span>
        <div className="ml-auto flex items-center gap-2">
          {actionContent}
        </div>
      </BannerShell>
    );
  }

  return (
    <BannerShell ariaLive="polite" className="border-b border-warning/15 bg-warning/[0.04] px-8 py-2.5">
      <CreditCard className="h-4 w-4 text-warning/70 flex-shrink-0" />
      <span className="text-xs text-warning/70">
        Your last payment didn&apos;t go through. We&apos;ll retry automatically.
      </span>
      <div className="ml-auto flex items-center gap-2">
        {isBillingManager && (
          <button
            onClick={handleUpdatePayment}
            className="text-2xs text-warning/70 hover:text-warning underline-offset-2 hover:underline transition-colors"
          >
            Update payment
          </button>
        )}
        <button onClick={handleDismiss} className="text-content-tertiary hover:text-content-secondary transition-colors" aria-label="Dismiss">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </BannerShell>
  );
}

function BannerShell({ children, className, ariaLive }: { children: React.ReactNode; className: string; ariaLive: 'polite' | 'assertive' }) {
  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, height: 0 }}
        animate={{ opacity: 1, height: 'auto' }}
        exit={{ opacity: 0, height: 0 }}
        role="alert"
        aria-live={ariaLive}
        className={className}
      >
        <div className="flex items-center gap-3">{children}</div>
      </motion.div>
    </AnimatePresence>
  );
}
