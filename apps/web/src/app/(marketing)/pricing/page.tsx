'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ScrollFadeIn } from '@/components/motion/scroll-fade-in';
import { Logo } from '@/components/brand/logo';
import { BillingToggle } from '@/components/pricing/billing-toggle';
import { PlanCard } from '@/components/pricing/plan-card';
import { FeatureMatrix } from '@/components/pricing/feature-matrix';
import { PricingFaq } from '@/components/pricing/pricing-faq';
import { EnterpriseCta } from '@/components/pricing/enterprise-cta';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { useUpgrade } from '@/hooks/use-upgrade';
import { PLANS } from '@/lib/pricing-data';
import type { PlanType } from '@tinyops/shared';

export default function PricingPage() {
  const [annual, setAnnual] = useState(false);
  const { billingStatus } = useBillingStatus();
  const { upgrade, loading } = useUpgrade();
  const currentPlan = (billingStatus?.plan ?? null) as PlanType | null;
  const stripeConfigured = billingStatus ? (billingStatus as Record<string, unknown>).stripeConfigured !== false : false;

  const handleUpgrade = (plan: Exclude<PlanType, 'free'>) => {
    if (!stripeConfigured && !currentPlan) {
      window.location.href = '/signup';
      return;
    }
    if (!currentPlan) {
      window.location.href = `/signup?plan=${plan}`;
      return;
    }
    upgrade(plan, annual ? 'annual' : 'monthly');
  };

  return (
    <main className="min-h-screen bg-surface-primary">
      {/* Nav */}
      <nav className="fixed top-0 inset-x-0 z-50 pt-3 px-4 md:px-6">
        <div className="max-w-4xl mx-auto flex items-center justify-between h-14 px-5 rounded-2xl border border-edge/20 bg-surface-primary/30 backdrop-blur-md">
          <Link href="/"><Logo size="sm" /></Link>
          <Link href="/" className="text-xs text-content-tertiary hover:text-content-secondary transition-colors">
            Home
          </Link>
        </div>
      </nav>

      {/* Hero */}
      <section className="pt-28 pb-12 px-6 text-center relative">
        <div className="absolute top-20 left-1/2 -translate-x-1/2 w-[600px] h-[300px] bg-[radial-gradient(ellipse,rgb(var(--emerald-3)/0.08),transparent_70%)] pointer-events-none" />
        <ScrollFadeIn>
          <h1 className="text-4xl md:text-5xl font-bold text-content-primary tracking-tight mb-4">
            Ship faster with guardrails, not blockers
          </h1>
          <p className="text-lg text-content-secondary mb-8">
            Start free. Every plan includes the visual rule builder, YAML editor, and all integrations.
          </p>
          <BillingToggle annual={annual} setAnnual={setAnnual} />
        </ScrollFadeIn>
      </section>

      {/* Plan Cards */}
      <section className="pb-8 px-6">
        <div className="max-w-5xl mx-auto grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 items-start">
          {PLANS.map((plan, i) => (
            <ScrollFadeIn key={plan.id} delay={i * 0.08}>
              <PlanCard
                plan={plan}
                annual={annual}
                currentPlan={currentPlan}
                onUpgrade={handleUpgrade}
                upgradeLoading={loading}
              />
            </ScrollFadeIn>
          ))}
        </div>
      </section>

      {/* Trust Bar */}
      <section className="py-10 px-6 border-y border-edge/20">
        <div className="max-w-3xl mx-auto flex flex-col gap-6 md:flex-row md:gap-12 items-center justify-center text-center">
          {[
            { value: '256-bit', label: 'AES-GCM encryption' },
            { value: '99.9%', label: 'uptime SLA' },
            { value: '0', label: 'data stored from your repos' },
          ].map((stat, i) => (
            <div key={stat.label} className="flex md:block items-center gap-3 md:gap-0">
              {i > 0 && <div className="hidden md:block h-8 w-px bg-edge absolute -left-6" />}
              <p className="text-2xl font-bold text-content-primary font-mono">{stat.value}</p>
              <p className="text-xs text-content-tertiary md:mt-1">{stat.label}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Feature Comparison Matrix */}
      <FeatureMatrix />

      {/* FAQ */}
      <PricingFaq />

      {/* Enterprise CTA */}
      <EnterpriseCta />
    </main>
  );
}
