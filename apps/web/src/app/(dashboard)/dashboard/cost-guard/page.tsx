'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { TrendingUp, ArrowRight, Settings, RefreshCw, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageTransition, StaggerList, StaggerItem } from '@/components/ui/motion';
import { apiClient } from '@/lib/api-client';
import { Skeleton } from '@/components/ui/skeleton';
import { FullPageError } from '@/components/ui/full-page-error';
import { formatErrorForUser } from '@/lib/format-error';
import { COST_GUARD_PACK_ID, COST_GUARD_RULES } from '@tinyops/shared';

interface PackStatusResponse {
  packId: string;
  activated: boolean;
  ruleCount: number;
  missingOptionalRules: string[];
}

export default function CostGuardPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [packStatus, setPackStatus] = useState<PackStatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadPackStatus = () => {
    setLoading(true);
    setError(null);
    apiClient
      .getPackStatus(COST_GUARD_PACK_ID)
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
            <TrendingUp className="h-8 w-8 text-accent" />
          </motion.div>

          <div>
            <h1 className="text-2xl font-semibold text-content-primary mb-2">
              Monitor your cloud costs automatically
            </h1>
            <p className="text-sm text-content-tertiary max-w-md mx-auto">
              Get alerts before your Vercel bill surprises you. Set budget thresholds and get notified instantly.
            </p>
          </div>

          <div className="space-y-2 text-left">
            {Object.values(COST_GUARD_RULES).map((rule) => (
              <div
                key={rule.name}
                className="flex items-center gap-3 rounded-lg border border-edge p-3"
              >
                <TrendingUp className="h-4 w-4 text-content-tertiary shrink-0" />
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
            onClick={() => router.push(`/onboarding?pack=${COST_GUARD_PACK_ID}`)}
          >
            Set up Cost Guard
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
          <h1 className="text-xl font-semibold text-content-primary">Cost Guard</h1>
          <p className="text-sm text-content-tertiary mt-1">
            {packStatus.ruleCount} {packStatus.ruleCount === 1 ? 'rule' : 'rules'} active
            {packStatus.missingOptionalRules.length > 0 && (
              <span> &middot; {packStatus.missingOptionalRules.length} optional rules available</span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => router.push('/dashboard/cost-guard/settings')}
          >
            <Settings className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <StaggerList className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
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
            <p className="text-2xs font-medium uppercase tracking-wider text-content-tertiary mb-3">Alerts This Month</p>
            <p className="text-2xl font-semibold text-content-primary">0</p>
          </div>
        </StaggerItem>
        <StaggerItem>
          <div className="rounded-xl border border-edge bg-surface-secondary p-5">
            <p className="text-2xs font-medium uppercase tracking-wider text-content-tertiary mb-3">Threshold</p>
            <p className="text-2xl font-semibold text-content-primary">$50</p>
          </div>
        </StaggerItem>
      </StaggerList>

      {packStatus.missingOptionalRules.length > 0 && (
        <div className="flex items-center gap-3 rounded-xl border border-accent/20 bg-accent/5 px-4 py-3">
          <AlertCircle className="h-4 w-4 text-accent shrink-0" />
          <p className="text-sm text-content-secondary flex-1">
            Connect Supabase to enable row limit monitoring.
          </p>
          <button
            onClick={() => router.push('/integrations')}
            className="text-xs text-accent hover:text-accent-muted transition-colors shrink-0"
          >
            Connect &rarr;
          </button>
        </div>
      )}
    </PageTransition>
  );
}
