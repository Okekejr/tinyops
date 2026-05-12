'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { AlertTriangle, Check, RefreshCw, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusPulse } from '@/components/ui/status-pulse';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api-client';
import { useBillingStatus } from '@/contexts/billing-status-context';
import Link from 'next/link';

interface SchedulerFailure {
  id: string;
  name: string;
  retrying?: boolean;
  resolved?: boolean;
  retryCount?: number;
}

export function RuleRestorationCard() {
  const { billingStatus, refresh } = useBillingStatus();
  const [state, setState] = useState<'idle' | 'restoring' | 'success' | 'error'>('idle');
  const [failures, setFailures] = useState<SchedulerFailure[]>([]);

  const showCard = billingStatus?.rulesRestorationFailedAt && billingStatus.paymentStatus === 'active';

  const handleRestore = async () => {
    setState('restoring');
    try {
      const result = await apiClient.restoreRules();

      if (result.restoredCount === 0 && result.schedulerFailures.length === 0) {
        setState('success');
        toast.info('All rules already active', { description: 'No restoration was needed.' });
        await refresh();
        return;
      }

      if (result.schedulerFailures.length > 0) {
        setFailures(result.schedulerFailures.map(f => ({ ...f, retrying: false, resolved: false })));
        setState('idle');
        toast.warning(`${result.restoredCount} rules restored — ${result.schedulerFailures.length} still activating`, {
          description: 'They will retry automatically within a few minutes.',
        });
      } else {
        setState('success');
        const breakdown = Object.entries(result.byMode).map(([mode, count]) => `${count} → ${mode}`).join(', ');
        toast.success(`${result.restoredCount} rules restored and active`, { description: breakdown });
        await refresh();
        setTimeout(() => setState('idle'), 3000);
      }
    } catch {
      setState('error');
      toast.error('Failed to restore rules. Please try again or contact support.');
      setTimeout(() => setState('idle'), 4000);
    }
  };

  const handleRetryOne = async (ruleId: string) => {
    setFailures(prev => prev.map(f => f.id === ruleId ? { ...f, retrying: true } : f));
    try {
      await apiClient.retryScheduler(ruleId);
      setFailures(prev => prev.map(f => f.id === ruleId ? { ...f, retrying: false, resolved: true } : f));
    } catch {
      setFailures(prev => prev.map(f => f.id === ruleId ? { ...f, retrying: false, retryCount: (f.retryCount ?? 0) + 1 } : f));
      const retryCount = failures.find(f => f.id === ruleId)?.retryCount ?? 0;
      if (retryCount >= 2) {
        toast.error('This rule has failed multiple attempts to activate', {
          description: 'It will continue retrying automatically. If still inactive after 10 minutes, contact support@tinyops.cc.',
          duration: 12000,
        });
      } else {
        toast.error('Retry failed. Will retry automatically within a few minutes.');
      }
    }
  };

  const unresolvedFailures = failures.filter(f => !f.resolved);

  return (
    <AnimatePresence>
      {(showCard || unresolvedFailures.length > 0) && (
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
              <p className="text-sm font-semibold text-content-primary">
                {unresolvedFailures.length > 0 ? 'Some rules could not be activated' : 'Rules need to be restored'}
              </p>
              <p className="text-xs text-content-tertiary mt-1">
                {unresolvedFailures.length > 0
                  ? `${unresolvedFailures.length} rule${unresolvedFailures.length > 1 ? 's are' : ' is'} not currently running. They will retry automatically within a few minutes. If this persists, contact support.`
                  : 'Some rules were paused when your plan was downgraded. Now that your plan is active again, we can restore them.'}
              </p>

              {unresolvedFailures.length > 0 && (
                <div className="mt-3 space-y-2">
                  {unresolvedFailures.map(failure => (
                    <div key={failure.id} className="flex items-center justify-between rounded-lg bg-surface-secondary px-3 py-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <StatusPulse status={failure.retrying ? 'warning' : 'critical'} size="sm" />
                        <Link href={`/rules/${failure.id}`} className="text-xs text-content-primary hover:text-accent transition-colors truncate">
                          {failure.name}
                        </Link>
                        {(failure.retryCount ?? 0) > 0 && (
                          <span className="text-2xs text-content-tertiary shrink-0">({failure.retryCount} {failure.retryCount === 1 ? 'retry' : 'retries'})</span>
                        )}
                      </div>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => handleRetryOne(failure.id)}
                        disabled={failure.retrying}
                        className="shrink-0 ml-2"
                        aria-label={`Retry activation for ${failure.name}`}
                      >
                        {failure.retrying ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              {!unresolvedFailures.length && (
                <div className="mt-3">
                  {state === 'success' ? (
                    <span className="text-xs text-success flex items-center gap-1">
                      <Check className="h-3.5 w-3.5" /> Rules restored successfully
                    </span>
                  ) : state === 'error' ? (
                    <span className="text-xs text-danger">Restoration failed. Please try again.</span>
                  ) : (
                    <Button size="sm" onClick={handleRestore} disabled={state === 'restoring'}>
                      {state === 'restoring' ? (
                        <><Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />Restoring...</>
                      ) : 'Restore rules'}
                    </Button>
                  )}
                </div>
              )}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
