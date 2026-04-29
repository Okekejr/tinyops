'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { Rocket, ArrowRight, Settings } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageTransition, StaggerList, StaggerItem } from '@/components/ui/motion';
import { apiClient } from '@/lib/api-client';
import { Skeleton } from '@/components/ui/skeleton';
import { FullPageError } from '@/components/ui/full-page-error';
import { formatErrorForUser } from '@/lib/format-error';
import { DEPLOY_SAFETY_PACK_ID, DEPLOY_SAFETY_RULES } from '@tinyops/shared';

interface PackStatusResponse {
  packId: string;
  activated: boolean;
  ruleCount: number;
  missingOptionalRules: string[];
}

export default function DeploySafetyPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [packStatus, setPackStatus] = useState<PackStatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadPackStatus = () => {
    setLoading(true);
    setError(null);
    apiClient
      .getPackStatus(DEPLOY_SAFETY_PACK_ID)
      .then((status) => setPackStatus(status))
      .catch((e) => { setError(formatErrorForUser(e)); })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadPackStatus();
  }, []);

  if (loading) {
    return (
      <PageTransition className="space-y-6">
        <Skeleton className="h-8 w-48" />
        <div className="grid grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-32" />
          ))}
        </div>
      </PageTransition>
    );
  }

  if (error) {
    return (
      <PageTransition>
        <FullPageError
          title="Unable to check setup status"
          detail={error}
          onRetry={loadPackStatus}
        />
      </PageTransition>
    );
  }

  if (!packStatus?.activated) {
    return (
      <PageTransition className="flex flex-col items-center justify-center min-h-[60vh] px-6">
        <div className="w-full max-w-lg text-center space-y-8">
          <motion.div
            animate={{ rotate: [0, -5, 5, 0] }}
            transition={{ duration: 2, ease: 'easeInOut' }}
            className="flex h-16 w-16 items-center justify-center rounded-2xl bg-accent/10 mx-auto"
          >
            <Rocket className="h-8 w-8 text-accent" />
          </motion.div>

          <div>
            <h1 className="text-2xl font-semibold text-content-primary mb-2">
              Stay informed on every deploy
            </h1>
            <p className="text-sm text-content-tertiary max-w-md mx-auto">
              Get Slack notifications when code ships to main. Catch risky late-week pushes before they cause weekend incidents.
            </p>
          </div>

          <div className="space-y-2 text-left">
            {Object.values(DEPLOY_SAFETY_RULES).map((rule) => (
              <div
                key={rule.name}
                className="flex items-center gap-3 rounded-lg border border-edge p-3"
              >
                <Rocket className="h-4 w-4 text-content-tertiary shrink-0" />
                <div className="flex-1">
                  <p className="text-sm text-content-primary">{rule.name}</p>
                  <p className="text-xs text-content-tertiary">{rule.description}</p>
                </div>
                {rule.status === 'coming_soon' && (
                  <span className="text-2xs text-content-tertiary bg-surface-tertiary px-2 py-0.5 rounded-full">
                    Soon
                  </span>
                )}
              </div>
            ))}
          </div>

          <Button
            size="lg"
            className="w-full"
            onClick={() => router.push(`/onboarding?pack=${DEPLOY_SAFETY_PACK_ID}`)}
          >
            Set up Deploy Safety
            <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </PageTransition>
    );
  }

  return (
    <PageTransition className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-content-primary">Deploy Safety</h1>
          <p className="text-sm text-content-tertiary mt-1">
            {packStatus.ruleCount} {packStatus.ruleCount === 1 ? 'rule' : 'rules'} active
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => router.push('/dashboard/deploy-safety/settings')}
        >
          <Settings className="h-3.5 w-3.5" />
        </Button>
      </div>

      <StaggerList className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <StaggerItem>
          <div className="rounded-xl border border-edge bg-surface-secondary p-5">
            <p className="text-2xs font-medium uppercase tracking-wider text-content-tertiary mb-3">Status</p>
            <p className="text-2xl font-semibold text-success">Active</p>
          </div>
        </StaggerItem>
        <StaggerItem>
          <div className="rounded-xl border border-edge bg-surface-secondary p-5">
            <p className="text-2xs font-medium uppercase tracking-wider text-content-tertiary mb-3">Rules</p>
            <p className="text-2xl font-semibold text-content-primary">{packStatus.ruleCount}</p>
          </div>
        </StaggerItem>
        <StaggerItem>
          <div className="rounded-xl border border-edge bg-surface-secondary p-5">
            <p className="text-2xs font-medium uppercase tracking-wider text-content-tertiary mb-3">Deploys Watched</p>
            <p className="text-2xl font-semibold text-content-primary">0</p>
          </div>
        </StaggerItem>
      </StaggerList>
    </PageTransition>
  );
}
