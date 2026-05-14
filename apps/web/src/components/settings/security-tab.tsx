'use client';

import { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Shield, Loader2 } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { apiClient } from '@/lib/api-client';
import type { PolicyWebhookStatus } from '@tinyops/shared';
import { AuthHealthIndicator } from './auth-health-indicator';
import { SessionsList } from './sessions-list';
import { SignOutAllSessions } from './sign-out-all-sessions';
import { PolicyWebhookConfig } from './policy-webhook-config';
import { PolicyWebhookSetup } from './policy-webhook-setup';
import { PolicyWebhookActivity } from './policy-webhook-activity';

export function SecurityTab() {
  const { data: session } = useSession();
  const orgRole = (session as { user?: { orgRole?: string } })?.user?.orgRole ?? 'member';
  const [status, setStatus] = useState<PolicyWebhookStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [showWizard, setShowWizard] = useState(false);
  const [wizardStartStep, setWizardStartStep] = useState(1);
  const [showActivity, setShowActivity] = useState(false);
  const [sessionCount, setSessionCount] = useState(0);

  const fetchStatus = useCallback(async () => {
    try {
      const result = await apiClient.getPolicyWebhookStatus();
      setStatus(result);
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  const handleSetupComplete = () => {
    setShowWizard(false);
    setLoading(true);
    fetchStatus();
  };

  const openWizard = (startStep = 1) => {
    setWizardStartStep(startStep);
    setShowWizard(true);
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-9 w-3/4" />
        <Skeleton className="h-9 w-1/2" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <AuthHealthIndicator orgRole={orgRole} />

      <SessionsList onSessionCountChange={setSessionCount} />

      <SignOutAllSessions
        sessionCount={sessionCount}
        onSuccess={() => setSessionCount(1)}
      />

      <div className="border-t border-edge pt-6" />

      <AnimatePresence mode="wait">
        {!status?.hasSecret ? (
          <motion.div
            key="empty"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2 }}
          >
            <div className="rounded-xl border border-dashed border-edge bg-surface-secondary/30 p-10 text-center">
              <div className="relative inline-flex items-center justify-center mb-5">
                <div className="absolute inset-0 rounded-full bg-accent/10 blur-xl scale-150" />
                <div className="relative h-14 w-14 rounded-2xl bg-surface-tertiary flex items-center justify-center">
                  <Shield className="h-7 w-7 text-accent" />
                </div>
              </div>
              <h3 className="text-base font-semibold text-content-primary mb-2">Connect GitHub Webhooks</h3>
              <p className="text-sm text-content-tertiary max-w-md mx-auto mb-6">
                Policy enforcement requires GitHub to notify TinyOps when pull requests are opened or updated. This takes about 60 seconds.
              </p>
              <Button size="md" onClick={() => openWizard(1)}>
                Set Up Webhook
              </Button>
              <p className="mt-4">
                <button
                  onClick={() => openWizard(1)}
                  className="text-xs text-accent hover:underline"
                >
                  Already configured? Verify existing connection
                </button>
              </p>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="configured"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2 }}
          >
            <PolicyWebhookConfig
              status={status}
              onOpenWizard={openWizard}
              onStatusChange={fetchStatus}
              onShowActivity={() => setShowActivity(true)}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {showActivity && status?.hasSecret && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium text-content-primary">Webhook Activity</h3>
            <button onClick={() => setShowActivity(false)} className="text-xs text-content-tertiary hover:text-content-secondary">
              Hide
            </button>
          </div>
          <PolicyWebhookActivity />
        </div>
      )}

      {showWizard && (
        <PolicyWebhookSetup
          startStep={wizardStartStep}
          orgId={status?.webhookUrl?.split('/').pop() ?? ''}
          onClose={handleSetupComplete}
          onComplete={handleSetupComplete}
        />
      )}

      <div className="pt-6 border-t border-edge">
        <a
          href="/changelog"
          className="text-xs text-content-tertiary hover:text-accent transition-colors"
        >
          View security changelog &rarr;
        </a>
      </div>
    </div>
  );
}
