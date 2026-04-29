'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useSearchParams, useRouter } from 'next/navigation';
import { useBillingStatus } from '@/contexts/billing-status-context';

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

      <h3 className="text-lg font-semibold text-content-primary mb-1">Payment successful</h3>
      <p className="text-sm text-content-tertiary mb-4">
        Your plan is active. All repos and rules are being restored.
      </p>

      {billingStatus && (
        <div className="space-y-1 mb-6 text-xs">
          <div className="flex justify-between">
            <span className="text-content-tertiary">Plan</span>
            <span className="text-success font-medium">
              {billingStatus.plan.charAt(0).toUpperCase() + billingStatus.plan.slice(1)}
            </span>
          </div>
        </div>
      )}

      <Button onClick={() => { setShow(false); router.replace('/settings?tab=billing'); }}>
        Continue
      </Button>
    </div>
  );
}
