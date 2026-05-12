'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { AlertTriangle, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api-client';
import { useBillingStatus } from '@/contexts/billing-status-context';

export function RuleRestorationCard() {
  const { billingStatus, refresh } = useBillingStatus();
  const [state, setState] = useState<'idle' | 'restoring' | 'success' | 'error'>('idle');

  const showCard = billingStatus?.rulesRestorationFailedAt && billingStatus.paymentStatus === 'active';

  const handleRestore = async () => {
    setState('restoring');
    try {
      const result = await apiClient.restoreRules();
      setState('success');
      const breakdown = Object.entries(result.byMode).map(([mode, count]) => `${count} → ${mode}`).join(', ');
      toast.success(`${result.restoredCount} rules restored`, { description: breakdown });
      await refresh();
      setTimeout(() => setState('idle'), 3000);
    } catch {
      setState('error');
      toast.error('Failed to restore rules. Please try again or contact support.');
      setTimeout(() => setState('idle'), 4000);
    }
  };

  return (
    <AnimatePresence>
      {showCard && (
        <motion.div
          key="rule-restoration-card"
          id="rule-restoration-card"
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: 0.25, ease: [0.4, 0, 0.2, 1] }}
          className="rounded-xl border border-warning/20 bg-warning/[0.03] p-6"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-warning shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="text-sm font-semibold text-content-primary">Rules could not be restored</p>
              <p className="text-xs text-content-tertiary mt-1">
                Some rules were paused when your previous payment failed. Now that your plan is active, we can restore them.
              </p>
              <div className="mt-3">
                {state === 'success' ? (
                  <span className="text-xs text-success flex items-center gap-1">
                    <Check className="h-3.5 w-3.5" /> Rules restored successfully
                  </span>
                ) : state === 'error' ? (
                  <span className="text-xs text-danger">Restoration failed. Please try again.</span>
                ) : (
                  <Button size="sm" onClick={handleRestore} disabled={state === 'restoring'}>
                    {state === 'restoring' ? 'Restoring...' : 'Restore rules'}
                  </Button>
                )}
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
