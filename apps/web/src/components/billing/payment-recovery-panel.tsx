'use client';

import { useState, useEffect, useRef } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { CreditCard, AlertCircle, CheckCircle2, Loader2, ExternalLink } from 'lucide-react';
import { Sheet } from '@/components/ui/sheet';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { apiClient } from '@/lib/api-client';
import { PLAN_PRICING } from '@tinyops/shared';

const DECLINE_REASONS: Record<string, string> = {
  insufficient_funds: 'Your bank declined the charge. Try a different card or contact your bank.',
  card_declined: 'This card was declined. Please try another card.',
  expired_card: 'This card has expired. Please use a different card.',
  processing_error: "We couldn't process this card right now. Please try again in a moment.",
};

export function PaymentRecoveryPanel() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { billingStatus, refresh } = useBillingStatus();
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    if (searchParams?.get('action') === 'update-payment') {
      setIsOpen(true);
    }
  }, [searchParams]);

  const handleClose = () => {
    setIsOpen(false);
    const params = new URLSearchParams(searchParams?.toString() ?? '');
    params.delete('action');
    const qs = params.toString();
    router.replace(`${window.location.pathname}${qs ? `?${qs}` : ''}`, { scroll: false });
  };

  const handleUpdatePayment = async () => {
    setLoading(true);
    setError(null);
    try {
      const { url } = await apiClient.createPortalSession();
      window.location.href = url;
    } catch (err) {
      setLoading(false);
      setError("We couldn't reach our payment processor. Check your connection and try again.");
    }
  };

  const retryAttemptedRef = useRef(false);

  const handleRetryPayment = async () => {
    setLoading(true);
    setError(null);
    retryAttemptedRef.current = true;
    try {
      await apiClient.syncBillingWithStripe();
      await refresh();
    } catch {
      retryAttemptedRef.current = false;
      setError('Retry failed. Please update your payment method.');
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!retryAttemptedRef.current || !billingStatus) return;
    retryAttemptedRef.current = false;
    setLoading(false);
    if (billingStatus.paymentStatus === 'active') {
      setSuccess(true);
    } else {
      setError('Payment still failing. Please update your card via the billing portal.');
    }
  }, [billingStatus]);

  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => {
      if (retryAttemptedRef.current) {
        retryAttemptedRef.current = false;
        setLoading(false);
        if (billingStatus?.paymentStatus !== 'active') {
          setError('Payment still failing. Please update your card via the billing portal.');
        }
      }
    }, 10_000);
    return () => clearTimeout(timer);
  }, [loading, billingStatus]);

  if (!billingStatus) return null;

  const daysSinceFailure = billingStatus.paymentFailedAt
    ? Math.floor((Date.now() - new Date(billingStatus.paymentFailedAt).getTime()) / 86400000)
    : 0;

  const planPrice = PLAN_PRICING[billingStatus.plan] ?? PLAN_PRICING['pro'];

  const milestones = [
    { day: 0, label: 'Payment failed', passed: daysSinceFailure >= 0 },
    { day: 3, label: 'First retry', passed: daysSinceFailure >= 3 },
    { day: 7, label: 'Features limited', passed: daysSinceFailure >= 7 },
    { day: 12, label: 'Final warning', passed: daysSinceFailure >= 12 },
    { day: 14, label: 'Downgrade', passed: daysSinceFailure >= 14 },
  ];

  return (
    <Sheet
      open={isOpen}
      onClose={handleClose}
      title="Update payment method"
      description="Resolve your payment issue to keep all features"
    >
      <div className="space-y-6">
        {success ? (
          <div className="flex flex-col items-center text-center py-8">
            <CheckCircle2 className="h-10 w-10 text-success mb-3" />
            <h3 className="text-sm font-medium text-content-primary">Payment received</h3>
            <p className="text-xs text-content-secondary mt-1">
              Your subscription is active. All features have been restored.
            </p>
            <button
              onClick={handleClose}
              className="mt-4 px-4 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors"
            >
              Done
            </button>
          </div>
        ) : (
          <>
            {/* Failed card info */}
            <div className="rounded-lg border border-edge bg-surface-tertiary/30 p-4">
              <div className="flex items-center gap-3">
                <div className="h-8 w-8 rounded-lg bg-danger/10 flex items-center justify-center">
                  <CreditCard className="h-4 w-4 text-danger" />
                </div>
                <div className="flex-1">
                  <p className="text-xs font-medium text-content-primary">
                    Payment of ${planPrice}/mo failed
                  </p>
                  <p className="text-2xs text-content-tertiary mt-0.5">
                    {billingStatus.paymentFailAttempts} attempt{billingStatus.paymentFailAttempts !== 1 ? 's' : ''} failed
                    {billingStatus.paymentFailedAt && (
                      <> &middot; Since {new Date(billingStatus.paymentFailedAt).toLocaleDateString()}</>
                    )}
                  </p>
                </div>
              </div>
            </div>

            {/* Timeline */}
            <div>
              <p className="text-2xs font-medium text-content-tertiary uppercase tracking-wider mb-3">
                What happens next
              </p>
              <div className="relative pl-4">
                <div className="absolute left-[7px] top-1 bottom-1 w-px bg-edge" />
                {milestones.map((m) => (
                  <div key={m.day} className="relative flex items-center gap-3 py-1.5">
                    <div className={`absolute left-0 h-[9px] w-[9px] rounded-full border-2 ${
                      m.passed
                        ? daysSinceFailure === m.day
                          ? 'border-accent bg-accent'
                          : 'border-content-tertiary bg-content-tertiary'
                        : 'border-edge bg-surface-secondary'
                    }`} style={{ transform: 'translateX(-3.5px)' }} />
                    <span className={`text-2xs ml-3 ${
                      daysSinceFailure >= m.day ? 'text-content-secondary' : 'text-content-tertiary'
                    }`}>
                      Day {m.day}: {m.label}
                    </span>
                    {daysSinceFailure === m.day && (
                      <span className="text-2xs text-accent font-medium">← You are here</span>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Error message */}
            {error && (
              <div className="flex items-start gap-2 rounded-lg bg-danger/5 border border-danger/20 p-3">
                <AlertCircle className="h-4 w-4 text-danger shrink-0 mt-0.5" />
                <p className="text-xs text-content-secondary">{error}</p>
              </div>
            )}

            {/* Actions */}
            <div className="space-y-3">
              <button
                onClick={handleUpdatePayment}
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors disabled:opacity-50"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ExternalLink className="h-3.5 w-3.5" />
                )}
                Update payment method
              </button>
              <button
                onClick={handleRetryPayment}
                disabled={loading}
                className="w-full py-2 px-4 rounded-lg border border-edge text-sm text-content-secondary hover:bg-surface-tertiary transition-colors disabled:opacity-50"
              >
                Retry with current card
              </button>
            </div>

            <p className="text-2xs text-content-tertiary text-center">
              Your data is safe. Update your payment method to keep all features.
            </p>
          </>
        )}
      </div>
    </Sheet>
  );
}
