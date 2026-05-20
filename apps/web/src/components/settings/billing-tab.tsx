'use client';

import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import Link from 'next/link';
import { Zap, ExternalLink, Check, AlertCircle, RefreshCw } from 'lucide-react';
import { showErrorToast } from '@/lib/error-toast';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { apiClient } from '@/lib/api-client';
import { cn, capitalize } from '@/lib/utils';
import { formatRelative } from '@/lib/format-time';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { useUpgrade } from '@/hooks/use-upgrade';
import { usePostUpgradeReturn } from '@/hooks/use-post-upgrade-return';
import { GracePeriodCard } from '@/components/billing/grace-period-card';
import { PaymentRecoveryForm } from '@/components/billing/payment-recovery-form';
import { RecoveryConfirmation } from '@/components/billing/recovery-confirmation';
import { BillingSyncStatus } from '@/components/billing/billing-sync-status';
import { BillingActivityLog } from '@/components/billing/billing-activity-log';
import { RuleRestorationCard } from '@/components/billing/rule-restoration-card';
import { RecoveryTimeline } from '@/components/billing/recovery-timeline';
import { RuleStateDiff } from '@/components/billing/rule-state-diff';
import { PaymentRecoveryPanel } from '@/components/billing/payment-recovery-panel';
import { PLAN_LIMITS } from '@tinyops/shared';
import type { PlanType } from '@tinyops/shared';
import { InlineError } from '@/components/ui/inline-error';
import { logger } from '@/lib/logger';
import { toast } from 'sonner';

export function UsageMeter({ label, used, limit }: { label: string; used: number; limit: number | string }) {
  const isUnlimited = limit === -1 || limit === 'Unlimited';
  const percentage = isUnlimited ? 10 : (used / (limit as number)) * 100;
  const exceeded = !isUnlimited && used > (limit as number);
  const isNearLimit = !isUnlimited && (percentage > 80 || exceeded);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs text-content-secondary">{label}</span>
        <span className="text-xs font-mono text-content-tertiary">
          {used} / {isUnlimited ? '∞' : limit}{exceeded ? ' (over limit)' : ''}
        </span>
      </div>
      <div className="relative h-1.5 rounded-full bg-surface-tertiary overflow-hidden">
        <motion.div
          initial={{ width: 0 }}
          animate={{ width: `${Math.min(percentage, 100)}%` }}
          transition={{ duration: 0.8, ease: [0.25, 0.46, 0.45, 0.94] }}
          className={cn('h-full rounded-full', isNearLimit ? 'bg-warning' : 'bg-accent')}
        />
        {!isUnlimited && (
          <div className="absolute top-0 h-full w-px bg-content-tertiary/20" style={{ left: '80%' }} />
        )}
      </div>
    </div>
  );
}

function UsageMini({ label, used, limit }: { label: string; used: number; limit: number | string }) {
  const isUnlimited = limit === -1 || limit === 'Unlimited';
  return (
    <div className="text-center">
      <p className="text-lg font-bold text-content-primary">
        {used}<span className="text-xs font-normal text-content-tertiary">/{isUnlimited ? '∞' : limit}</span>
      </p>
      <p className="text-2xs text-content-tertiary mt-0.5">{label}</p>
    </div>
  );
}

function TrialBadge({ trialEndsAt }: { trialEndsAt: string }) {
  const daysRemaining = Math.ceil((new Date(trialEndsAt).getTime() - Date.now()) / 86400000);
  const { upgrade } = useUpgrade();
  return (
    <p className={cn(
      'text-xs mt-0.5',
      daysRemaining > 7 && 'text-content-tertiary',
      daysRemaining <= 7 && daysRemaining > 3 && 'text-amber-500',
      daysRemaining <= 3 && 'text-amber-500 font-medium',
    )}>
      {daysRemaining <= 3 && <span className="inline-block w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse mr-1.5" />}
      Pro trial · {daysRemaining} day{daysRemaining !== 1 ? 's' : ''} remaining
      {daysRemaining <= 3 && (
        <button
          onClick={() => upgrade('pro', 'monthly')}
          className="ml-2 text-accent hover:text-accent-muted transition-colors"
        >
          Add payment method
        </button>
      )}
    </p>
  );
}

export function BillingTab() {
  const [portalLoading, setPortalLoading] = useState(false);
  const [usageCheckStatus, setUsageCheckStatus] = useState<{ lastCheckedAt: string | null } | null>(null);
  const [usageCheckError, setUsageCheckError] = useState(false);
  const [usageRetrying, setUsageRetrying] = useState(false);
  const [reconciliation, setReconciliation] = useState<{ completedAt?: string; mismatchCount?: number } | null>(null);
  const { billingStatus, loading, refresh } = useBillingStatus();
  const { upgrade, loading: upgradeLoading } = useUpgrade();
  usePostUpgradeReturn();

  useEffect(() => {
    apiClient.getUsageCheckStatus()
      .then((data) => { setUsageCheckStatus(data); setUsageCheckError(false); })
      .catch((err) => { logger.error('Failed to load billing data', { err }); setUsageCheckError(true); });
  }, []);

  useEffect(() => {
    apiClient.getCombinedHealth()
      .then(data => {
        const r = data.reconciliation;
        setReconciliation(r ? { completedAt: r.completedAt, mismatchCount: r.mismatchCount } : null);
      })
      .catch(() => setReconciliation(null));
  }, []);

  const handleManageBilling = async () => {
    setPortalLoading(true);
    try {
      const { url } = await apiClient.createPortalSession();
      window.location.href = url;
    } catch (e) {
      showErrorToast(e);
    } finally {
      setPortalLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-8">
        <Skeleton className="h-48 rounded-xl" />
        <Skeleton className="h-32 rounded-xl" />
      </div>
    );
  }

  if (!billingStatus) {
    return (
      <div className="rounded-xl border border-warning/20 bg-warning/5 p-6 space-y-4">
        <div className="flex items-start gap-3">
          <AlertCircle className="h-5 w-5 text-warning flex-shrink-0 mt-0.5" />
          <div>
            <h3 className="text-sm font-medium text-content-primary">
              Billing data temporarily unavailable
            </h3>
            <p className="text-xs text-content-secondary mt-1">
              Your subscription is active. Plan limits and usage tracking are unaffected.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Button variant="secondary" size="sm" onClick={() => refresh()}>
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
            Retry
          </Button>
        </div>
      </div>
    );
  }

  const { plan, paymentStatus, usage, isBillingManager, hasStripeCustomer } = billingStatus;
  const stripeConfigured = (billingStatus as Record<string, unknown>).stripeConfigured === true;
  const planLabel = plan.charAt(0).toUpperCase() + plan.slice(1);
  const isPastDue = paymentStatus === 'past_due';
  const isUnpaid = paymentStatus === 'unpaid';

  const TIER_ORDER: PlanType[] = ['free', 'pro', 'team', 'business'];
  const currentIndex = TIER_ORDER.indexOf(plan as PlanType);
  const nextTier = TIER_ORDER[currentIndex + 1] as Exclude<PlanType, 'free'> | undefined;

  return (
    <div className="space-y-8">
      <PaymentRecoveryPanel />
      <RecoveryConfirmation />
      {billingStatus.recoveryTimeline && <RecoveryTimeline timeline={billingStatus.recoveryTimeline} />}
      {billingStatus.rulesRestored && billingStatus.rulesRestored.restoredCount > 0 && (
        <RuleStateDiff rules={Object.entries(billingStatus.rulesRestored.byMode).map(([mode, count]) => ({
          name: `${count} rule${count !== 1 ? 's' : ''}`,
          previousMode: 'disabled',
          restoredMode: mode,
        }))} />
      )}
      {billingStatus.rulesRestorationFailedAt && <RuleRestorationCard />}
      {hasStripeCustomer && <BillingSyncStatus billingInterval={(billingStatus as Record<string, unknown>).billingInterval as 'month' | 'year' | null ?? null} />}
      {(isPastDue || isUnpaid) && <GracePeriodCard />}
      {isUnpaid && <PaymentRecoveryForm />}

      {/* Hero card */}
      <div className={cn(
        'rounded-xl border p-6 relative overflow-hidden',
        isPastDue
          ? 'border-warning/20 bg-warning/[0.02]'
          : 'border-accent/20 bg-gradient-to-br from-accent/[0.04] to-transparent',
      )}>
        <div className={cn(
          'absolute inset-0 opacity-20 pointer-events-none',
          !isPastDue && 'bg-[radial-gradient(ellipse_at_top_right,rgb(var(--accent-raw,52_211_153)/0.15),transparent_70%)]',
        )} />

        <div className="relative">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-3">
              <div className={cn(
                'flex h-10 w-10 items-center justify-center rounded-xl',
                isPastDue ? 'bg-warning/10' : 'bg-accent/10',
              )}>
                <Zap className={cn('h-5 w-5', isPastDue ? 'text-warning' : 'text-accent')} />
              </div>
              <div>
                <p className="text-sm font-semibold text-content-primary">{planLabel} Plan</p>
                <p className="text-xs text-content-tertiary">
                  {isPastDue && 'Payment issue. '}
                  {plan === 'free' ? 'Perfect for getting started' : `$${plan === 'pro' ? '19' : plan === 'team' ? '49' : '99'}/mo`}
                </p>
                {billingStatus.trialEndsAt && new Date(billingStatus.trialEndsAt) > new Date() && (
                  <TrialBadge trialEndsAt={billingStatus.trialEndsAt} />
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {hasStripeCustomer && isBillingManager && (
                <Button variant="ghost" size="sm" onClick={handleManageBilling} disabled={portalLoading}>
                  Manage Billing
                </Button>
              )}
              {nextTier && stripeConfigured && (
                <Button size="sm" onClick={() => upgrade(nextTier)} loading={upgradeLoading === nextTier}>
                  Upgrade to {capitalize(nextTier)}
                </Button>
              )}
            </div>
          </div>

          {/* Usage meters inside hero */}
          <div className="grid grid-cols-3 gap-6 py-4 px-2 rounded-lg bg-surface-primary/50 border border-edge/30">
            <UsageMini label="Team members" used={usage.teamMembers?.used ?? 0} limit={usage.teamMembers?.limit ?? 'Unlimited'} />
            <UsageMini label="Rules" used={usage.rules.used} limit={usage.rules.limit} />
            <UsageMini label="Executions" used={usage.executionsPerDay.used} limit={usage.executionsPerDay.limit} />
          </div>
        </div>
      </div>

      {/* Detailed usage */}
      <div className="space-y-4">
        <h3 className="text-sm font-medium text-content-primary">Usage Details</h3>
        <UsageMeter label="Team members" used={usage.teamMembers?.used ?? 0} limit={usage.teamMembers?.limit ?? 'Unlimited'} />
        <UsageMeter label="Rules" used={usage.rules.used} limit={usage.rules.limit} />
        <UsageMeter label="Executions today" used={usage.executionsPerDay.used} limit={usage.executionsPerDay.limit} />
        <UsageMeter label="Integrations" used={usage.integrations.used} limit={usage.integrations.limit} />
      </div>

      {usageCheckStatus && (
        <div className="flex items-center gap-1.5">
          <p className="text-2xs text-content-tertiary">
            Usage limits last verified: {usageCheckStatus.lastCheckedAt
              ? formatRelative(usageCheckStatus.lastCheckedAt)
              : 'Waiting for first check'}
          </p>
          {reconciliation?.completedAt && (
            <>
              <span className="w-px h-3 bg-edge" />
              <span className="text-2xs text-content-tertiary">Billing verified: {formatRelative(reconciliation.completedAt)}</span>
            </>
          )}
          <InfoTooltip text="Usage is checked automatically every 15 minutes during active billing periods." />
        </div>
      )}
      {usageCheckError && (
        <InlineError
          compact
          message="Couldn't verify current usage status"
          retrying={usageRetrying}
          onRetry={() => {
            setUsageRetrying(true);
            apiClient.getUsageCheckStatus()
              .then((data) => { setUsageCheckStatus(data); setUsageCheckError(false); toast.success('Usage status verified'); })
              .catch(() => setUsageCheckError(true))
              .finally(() => setUsageRetrying(false));
          }}
          className="mt-3"
        />
      )}

      {/* Plan comparison */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium text-content-primary">Plans</h3>
          <a
            href="https://docs.tinyops.cc/billing/pricing"
            target="_blank"
            rel="noopener noreferrer"
            className="text-2xs text-accent hover:underline inline-flex items-center gap-1"
          >
            Plans and pricing <ExternalLink className="h-2.5 w-2.5" />
          </a>
        </div>
        <div className="grid grid-cols-4 gap-3">
          {[
            { name: 'Free', price: '$0', features: `${PLAN_LIMITS.free.maxRules} rules, ${PLAN_LIMITS.free.maxExecutionsPerDay}/day` },
            { name: 'Pro', price: '$19/mo', features: `${PLAN_LIMITS.pro.maxRules} rules, ${(PLAN_LIMITS.pro.maxExecutionsPerDay / 1000).toFixed(0)}K/day` },
            { name: 'Team', price: '$49/mo', features: 'Unlimited rules' },
            { name: 'Business', price: '$99/mo', features: 'Everything + SSO' },
          ].map((p) => {
            const isCurrent = p.name.toLowerCase() === plan;
            const tierIndex = TIER_ORDER.indexOf(p.name.toLowerCase() as PlanType);
            const isUpgrade = tierIndex > currentIndex;
            return (
              <div key={p.name} className={cn(
                'rounded-xl border p-4 text-center transition-colors relative',
                isCurrent ? 'border-accent/30 bg-accent/[0.02]' : 'border-edge hover:border-edge-secondary',
              )}>
                {isCurrent && (
                  <div className="absolute top-0 left-2 right-2 h-0.5 rounded-full bg-gradient-to-r from-transparent via-accent to-transparent" />
                )}
                <p className="text-sm font-semibold text-content-primary">{p.name}</p>
                <p className="text-lg font-bold text-content-primary mt-1">{p.price}</p>
                <p className="text-2xs text-content-tertiary mt-1">{p.features}</p>
                {isCurrent && (
                  <span className="inline-flex items-center gap-1 mt-2 text-2xs text-accent">
                    <Check className="h-2.5 w-2.5" /> Your plan
                  </span>
                )}
                {isUpgrade && stripeConfigured && (
                  <Button variant="ghost" size="xs" className="mt-2 w-full" onClick={() => upgrade(p.name.toLowerCase() as Exclude<PlanType, 'free'>)}>
                    Upgrade
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Quick actions */}
      {plan !== 'business' && (
        <div className="rounded-xl border border-edge p-4">
          <p className="text-xs text-content-tertiary mb-3">Quick actions</p>
          <div className="flex flex-wrap gap-2">
            {nextTier && stripeConfigured && (
              <Button size="sm" onClick={() => upgrade(nextTier)} loading={upgradeLoading === nextTier}>
                Upgrade to {capitalize(nextTier)}
              </Button>
            )}
            {hasStripeCustomer && (
              <Button variant="ghost" size="sm" onClick={handleManageBilling}>Update payment method</Button>
            )}
            <Link href="/pricing">
              <Button variant="ghost" size="sm">Compare all plans</Button>
            </Link>
          </div>
        </div>
      )}

      {/* Empty state for never-subscribed free users */}
      {plan === 'free' && !hasStripeCustomer && (
        <p className="text-xs text-content-tertiary">
          You&apos;re on the Free plan.{' '}
          <Link href="/pricing" className="text-accent hover:underline">Compare plans</Link>{' '}
          to unlock more rules, faster polling, and team features.
        </p>
      )}

      {hasStripeCustomer && <BillingActivityLog />}
    </div>
  );
}
