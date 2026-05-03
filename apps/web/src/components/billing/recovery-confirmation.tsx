'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useSearchParams, useRouter } from 'next/navigation';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { PLAN_LIMITS, type PlanType } from '@tinyops/shared';

export function RecoveryConfirmation() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { billingStatus, refresh } = useBillingStatus();
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (searchParams.get('status') === 'success') {
      setShow(true);
      refresh();
    }
  }, [searchParams, refresh]);

  if (!show) return null;

  return (
    <div className="rounded-xl border border-success/20 bg-success/[0.02] p-8 text-center">
      <motion.div
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        transition={{ type: 'spring', stiffness: 300, damping: 22 }}
      >
        <Check className="h-12 w-12 text-success mx-auto mb-4" />
      </motion.div>

      {billingStatus && (() => {
        const plan = billingStatus.plan as PlanType;
        const planLabel = plan.charAt(0).toUpperCase() + plan.slice(1);
        const limits = PLAN_LIMITS[plan];
        return (
          <>
            <h3 className="text-lg font-semibold text-content-primary mb-1">Welcome to {planLabel}</h3>
            <p className="text-sm text-content-tertiary mb-4">
              Your limits just expanded. Here&apos;s what changed:
            </p>
            <div className="inline-grid grid-cols-2 gap-x-8 gap-y-2 text-left text-xs mb-6">
              <span className="text-content-tertiary">Rules</span>
              <span className="text-accent font-mono">{limits.maxRules === -1 ? 'Unlimited' : limits.maxRules}</span>
              <span className="text-content-tertiary">Executions/day</span>
              <span className="text-accent font-mono">{limits.maxExecutionsPerDay === -1 ? 'Unlimited' : limits.maxExecutionsPerDay.toLocaleString()}</span>
              <span className="text-content-tertiary">Integrations</span>
              <span className="text-accent font-mono">{limits.integrations === -1 ? 'Unlimited' : limits.integrations}</span>
            </div>
          </>
        );
      })()}
      {!billingStatus && (
        <>
          <h3 className="text-lg font-semibold text-content-primary mb-1">Payment successful</h3>
          <p className="text-sm text-content-tertiary mb-4">Your plan is being activated.</p>
        </>
      )}

      <Button onClick={() => { setShow(false); router.push('/dashboard'); }}>
        Back to Dashboard
      </Button>
    </div>
  );
}
