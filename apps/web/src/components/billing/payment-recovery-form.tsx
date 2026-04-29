'use client';

import { useState } from 'react';
import { Loader2, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { apiClient } from '@/lib/api-client';
import { PLAN_LIMITS } from '@tinyops/shared';

export function PaymentRecoveryForm() {
  const { billingStatus } = useBillingStatus();
  const [loading, setLoading] = useState(false);

  if (!billingStatus || billingStatus.paymentStatus !== 'unpaid') return null;
  if (!billingStatus.isBillingManager) return null;

  const free = PLAN_LIMITS.free;
  const pro = PLAN_LIMITS.pro;
  const features = [
    { label: `${pro.maxProtectedRepos} repos`, detail: `currently limited to ${free.maxProtectedRepos}` },
    { label: `${pro.maxRules} rules`, detail: `currently limited to ${free.maxRules}` },
    { label: `${pro.maxExecutionsPerDay.toLocaleString()} executions/day`, detail: `currently ${free.maxExecutionsPerDay}` },
    { label: 'Real-time alerts', detail: 'currently disabled' },
  ];

  const priceId = process.env.NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID;
  if (!priceId) return null;

  const handleReactivate = async () => {
    setLoading(true);
    try {
      const { url } = await apiClient.createCheckoutSession(priceId);
      window.location.href = url;
    } catch {
      setLoading(false);
      window.location.href = '/settings?tab=billing';
    }
  };

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary/50 p-6">
      <h3 className="text-sm font-semibold text-content-primary mb-1">Reactivate Pro</h3>
      <p className="text-xs text-content-tertiary mb-4">
        Update your payment method to restore your plan.
      </p>

      <div className="space-y-2 mb-4">
        <p className="text-2xs text-content-tertiary uppercase tracking-wider font-medium">What you&apos;ll get back</p>
        {features.map((f) => (
          <div key={f.label} className="flex items-center gap-2 text-xs">
            <Check className="h-3.5 w-3.5 text-success flex-shrink-0" />
            <span className="text-content-secondary">{f.label}</span>
            <span className="text-content-tertiary">({f.detail})</span>
          </div>
        ))}
      </div>

      <Button className="w-full" onClick={handleReactivate} disabled={loading}>
        {loading ? (
          <><Loader2 className="h-4 w-4 animate-spin mr-2" />Processing...</>
        ) : (
          'Reactivate Pro — $19/mo'
        )}
      </Button>

      <p className="text-2xs text-content-tertiary mt-3 text-center">
        Your billing cycle resets today. Powered by Stripe.
      </p>
    </div>
  );
}
