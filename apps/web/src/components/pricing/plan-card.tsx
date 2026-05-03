'use client';

import { motion } from 'framer-motion';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { PlanCardData } from '@/lib/pricing-data';
import type { PlanType } from '@tinyops/shared';

interface PlanCardProps {
  plan: PlanCardData;
  annual: boolean;
  currentPlan?: PlanType | null;
  onUpgrade?: (planId: Exclude<PlanType, 'free'>) => void;
  upgradeLoading?: string | null;
}

const TIER_ORDER: PlanType[] = ['free', 'pro', 'team', 'business'];

export function PlanCard({ plan, annual, currentPlan, onUpgrade, upgradeLoading }: PlanCardProps) {
  const price = annual ? plan.annual : plan.monthly;
  const isPro = plan.id === 'pro';
  const isCurrent = currentPlan === plan.id;
  const isUpgrade = currentPlan ? TIER_ORDER.indexOf(plan.id) > TIER_ORDER.indexOf(currentPlan) : false;
  const isLower = currentPlan ? TIER_ORDER.indexOf(plan.id) < TIER_ORDER.indexOf(currentPlan) : false;

  function getCta() {
    if (isCurrent) return { label: 'Current Plan', disabled: true, variant: 'secondary' as const };
    if (isLower) return { label: 'Included', disabled: true, variant: 'secondary' as const };
    if (plan.id === 'business') return { label: 'Contact Sales', disabled: false, variant: 'secondary' as const };
    if (currentPlan && isUpgrade) return { label: `Upgrade to ${plan.name}`, disabled: false, variant: isPro ? 'primary' as const : 'secondary' as const };
    return { label: plan.cta, disabled: false, variant: isPro ? 'primary' as const : 'secondary' as const };
  }

  const cta = getCta();

  return (
    <div className={cn(
      'relative rounded-xl border p-6 flex flex-col',
      isPro && [
        'border-accent/40 bg-gradient-to-b from-accent/[0.04] to-transparent',
        'ring-1 ring-accent/20',
        'shadow-[0_0_40px_-12px_rgb(var(--emerald-3)/0.2)]',
        'md:-mt-2 md:pb-8',
      ],
      !isPro && 'border-edge bg-surface-secondary/30',
    )}>
      {isPro && (
        <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-gradient-to-r from-accent to-accent-hover px-3 py-0.5 text-2xs font-semibold text-surface-primary shadow-[0_2px_8px_rgb(var(--emerald-3)/0.3)]">
          Most Popular
        </span>
      )}

      <h3 className="text-sm font-semibold text-content-primary mb-1">{plan.name}</h3>
      <p className="text-xs text-content-tertiary mb-4">{plan.description}</p>

      <div className="flex items-baseline gap-1 mb-6">
        <motion.span
          key={`${plan.id}-${annual}`}
          initial={{ opacity: 0, y: -10, filter: 'blur(4px)' }}
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          transition={{ duration: 0.3, ease: [0.25, 0.46, 0.45, 0.94] }}
          className="text-3xl font-bold text-content-primary"
        >
          ${price}
        </motion.span>
        <span className="text-sm text-content-tertiary">
          {plan.id === 'free' ? '' : annual ? '/year' : '/mo'}
        </span>
      </div>

      <ul className="space-y-2.5 mb-6 flex-1">
        {plan.highlights.map((feature) => (
          <li key={feature} className="flex items-center gap-2 text-sm text-content-secondary">
            <Check className="h-3.5 w-3.5 text-accent shrink-0" />
            {feature}
          </li>
        ))}
      </ul>

      {plan.id === 'business' && !isCurrent ? (
        <a href="mailto:hello@tinyops.cc?subject=TinyOps%20Business%20Plan">
          <Button variant={cta.variant} size="md" className="w-full" disabled={cta.disabled}>
            {cta.label}
          </Button>
        </a>
      ) : plan.id === 'free' && !currentPlan ? (
        <a href="/signup">
          <Button variant={cta.variant} size="md" className="w-full" disabled={cta.disabled}>
            {cta.label}
          </Button>
        </a>
      ) : (
        <Button
          variant={cta.variant}
          size="md"
          className="w-full"
          disabled={cta.disabled}
          loading={upgradeLoading === plan.id}
          onClick={() => {
            if (!cta.disabled && onUpgrade && plan.id !== 'free') {
              onUpgrade(plan.id as Exclude<PlanType, 'free'>);
            }
          }}
        >
          {cta.label}
        </Button>
      )}
    </div>
  );
}
