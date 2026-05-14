'use client';

import { useState } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Check, Minus, Plus, ArrowRight, Info } from 'lucide-react';
import { toast, Toaster } from 'sonner';
import { MarketingNav } from '@/components/marketing/marketing-nav';
import { MarketingFooter } from '@/components/marketing/marketing-footer';
import { ScrollFadeIn } from '@/components/motion/scroll-fade-in';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { useUpgrade } from '@/hooks/use-upgrade';
import { PLANS, FEATURES, BILLING_FAQS } from '@/lib/pricing-data';
import type { PlanType } from '@tinyops/shared';

const VALID_PLANS: PlanType[] = ['free', 'pro', 'team', 'business'];

export default function PricingPage() {
  const [annual, setAnnual] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const { billingStatus, loading: billingLoading } = useBillingStatus();
  const { upgrade, loading } = useUpgrade();
  const prefersReducedMotion = useReducedMotion();

  const currentPlan: PlanType | null = billingStatus?.plan && VALID_PLANS.includes(billingStatus.plan as PlanType)
    ? (billingStatus.plan as PlanType)
    : null;
  const stripeConfigured = billingStatus?.stripeConfigured === true;
  const billingResolved = billingStatus !== null && !billingLoading;

  const handleUpgrade = (plan: Exclude<PlanType, 'free'>) => {
    if (billingLoading) {
      toast.info('Loading your plan info...');
      return;
    }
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
      <MarketingNav links={[
        { href: '/pricing', label: 'Pricing' },
        { href: '/changelog', label: 'Changelog' },
        { href: 'https://docs.tinyops.cc', label: 'Docs' },
      ]} />

      {/* Hero */}
      <section className="pt-32 md:pt-44 pb-16 px-6">
        <div className="max-w-5xl mx-auto text-center">
          <ScrollFadeIn>
            <p className="text-sm font-medium text-accent mb-4 tracking-wide">Pricing</p>
            <h1 className="text-4xl md:text-6xl font-bold text-content-primary tracking-tight leading-none mb-6">
              Start free. Scale when your
              <br />
              team needs governance.
            </h1>
            <p className="text-lg text-content-secondary max-w-xl mx-auto mb-6">
              Every plan includes all integrations, the visual rule builder, and full enforcement capabilities. Paid plans unlock higher limits and team features.
            </p>
          </ScrollFadeIn>

          <ScrollFadeIn delay={0.05}>
            <div className="flex items-center justify-center gap-2 mb-8">
              <div className="h-2 w-2 rounded-full bg-accent" />
              <span className="text-sm text-content-secondary font-mono">
                Works with GitHub, Vercel, and Slack
              </span>
            </div>
          </ScrollFadeIn>

          {/* Billing Toggle */}
          <ScrollFadeIn delay={0.1}>
            <div className="inline-flex items-center gap-3">
              <div className="relative inline-flex rounded-full bg-surface-secondary border border-edge p-1 w-[180px]">
                <motion.div
                  className="absolute top-1 bottom-1 w-[calc(50%-4px)] rounded-full bg-accent/15 border border-accent/30"
                  animate={{ left: annual ? 'calc(50% + 2px)' : '4px' }}
                  transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }}
                />
                <button
                  onClick={() => setAnnual(false)}
                  className={cn(
                    'relative z-10 rounded-full py-1.5 text-sm font-medium transition-colors w-1/2 text-center',
                    !annual ? 'text-content-primary' : 'text-content-tertiary hover:text-content-secondary',
                  )}
                >
                  Monthly
                </button>
                <button
                  onClick={() => setAnnual(true)}
                  className={cn(
                    'relative z-10 rounded-full py-1.5 text-sm font-medium transition-colors w-1/2 text-center',
                    annual ? 'text-content-primary' : 'text-content-tertiary hover:text-content-secondary',
                  )}
                >
                  Annual
                </button>
              </div>
              <span
                className={cn(
                  'rounded-full bg-accent/10 border border-accent/20 px-2.5 py-1 text-2xs font-medium text-accent transition-opacity duration-300',
                  annual ? 'opacity-100' : 'opacity-0',
                )}
              >
                Save 2 months
              </span>
            </div>
          </ScrollFadeIn>
        </div>
      </section>

      {/* Plan Cards */}
      <section className="pb-20 px-6">
        <div className="max-w-5xl mx-auto">
          {billingResolved && !stripeConfigured && (
            <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-4 py-3 mb-6 flex items-center gap-3">
              <Info className="h-4 w-4 text-amber-500 shrink-0" />
              <p className="text-xs text-content-secondary">
                Billing is being set up for your organization. Upgrades will be available shortly.{' '}
                <a href="mailto:hello@tinyops.cc" className="text-accent hover:underline">Contact us</a> if you need help.
              </p>
            </div>
          )}

          {/* Free Tier Hero Card */}
          <ScrollFadeIn>
            <div className="relative rounded-2xl border border-accent/40 bg-gradient-to-br from-accent/[0.04] to-transparent ring-1 ring-accent/20 shadow-[0_0_80px_-12px_rgb(var(--emerald-3)/0.12)] p-5 sm:p-6 md:p-8 lg:p-10 mb-6">
              <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-6 md:gap-8 items-center">
                <div>
                  <div className="flex items-baseline gap-2 mb-3">
                    <span className="text-5xl font-bold text-content-primary tracking-tight font-mono">$0</span>
                    <span className="text-sm text-content-tertiary">forever</span>
                  </div>
                  <h3 className="text-xl font-semibold text-content-primary mb-2">Free</h3>
                  <p className="text-sm text-content-secondary mb-2 max-w-md">
                    {PLANS[0].description}
                  </p>
                  <p className="text-xs text-content-tertiary mb-4 max-w-md">
                    Create rules like &ldquo;block deploys on Fridays&rdquo; or &ldquo;alert when Vercel bill tops $50&rdquo; in minutes.
                  </p>
                  <div className="flex flex-col gap-2">
                    <div className="h-12 flex items-center">
                      {billingLoading && billingStatus === null ? (
                        <Button variant="primary" size="lg" className="text-base px-8 h-12 opacity-40 animate-pulse pointer-events-none" aria-busy="true" aria-label="Loading plan information">
                          Get started free
                        </Button>
                      ) : billingResolved && currentPlan === 'free' ? (
                        <Button variant="secondary" size="lg" className="text-base px-8 h-12" disabled>
                          Current Plan
                        </Button>
                      ) : !currentPlan ? (
                        <Link href="/waitlist">
                          <Button variant="primary" size="lg" className="text-base px-8 h-12 shadow-xl shadow-accent/15">
                            Get started free
                          </Button>
                        </Link>
                      ) : (
                        <Button variant="secondary" size="lg" className="text-base px-8 h-12" disabled>
                          Included
                        </Button>
                      )}
                    </div>
                    <p className="text-xs text-content-secondary">No credit card required</p>
                  </div>
                </div>

                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3" role="list">
                  {PLANS[0].highlights.map((feature) => (
                    <li key={feature} className="flex items-center gap-2 text-sm text-content-secondary">
                      <Check className="h-3.5 w-3.5 text-accent shrink-0" aria-hidden="true" />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </ScrollFadeIn>

          {/* Paid Plans */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
          {PLANS.filter(plan => plan.id !== 'free').map((plan, i) => {
            const price = annual ? plan.annual : plan.monthly;
            const isPro = plan.id === 'pro';
            const isCurrent = billingResolved && currentPlan === plan.id;
            const tierOrder: PlanType[] = ['free', 'pro', 'team', 'business'];
            const isUpgrade = billingResolved && currentPlan
              ? tierOrder.indexOf(plan.id) > tierOrder.indexOf(currentPlan)
              : false;
            const isLower = billingResolved && currentPlan
              ? tierOrder.indexOf(plan.id) < tierOrder.indexOf(currentPlan)
              : false;

            let ctaLabel = plan.cta;
            let ctaDisabled = false;
            let ctaVariant: 'primary' | 'secondary' = isPro ? 'primary' : 'secondary';
            if (isCurrent) { ctaLabel = 'Current Plan'; ctaDisabled = true; ctaVariant = 'secondary'; }
            else if (isLower) { ctaLabel = 'Included'; ctaDisabled = true; ctaVariant = 'secondary'; }
            else if (plan.id === 'business') { ctaLabel = 'Contact Sales'; ctaVariant = 'secondary'; }
            else if (billingResolved && currentPlan && isUpgrade) { ctaLabel = `Upgrade to ${plan.name}`; }

            return (
              <ScrollFadeIn key={plan.id} delay={i * 0.06}>
                <div className={cn(
                  'relative rounded-2xl border p-6 flex flex-col h-full transition-all duration-300',
                  isPro && [
                    'border-accent/40',
                    'bg-gradient-to-b from-accent/[0.06] to-transparent',
                    'ring-1 ring-accent/20',
                    'shadow-[0_0_80px_-12px_rgb(var(--emerald-3)/0.15)]',
                  ],
                  !isPro && 'border-edge/60 bg-surface-secondary/20 hover:border-edge hover:bg-surface-secondary/40',
                )}>
                  {isPro && (
                    <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-medium bg-accent/10 text-accent border border-accent/20 mb-3">
                      Most Popular
                    </span>
                  )}

                  <h3 className="text-base font-semibold text-content-primary mb-1">{plan.name}</h3>
                  <p className="text-xs text-content-tertiary mb-5">{plan.description}</p>

                  <div className="flex items-baseline gap-1 mb-6">
                    <motion.span
                      key={`${plan.id}-${annual}`}
                      initial={{ opacity: 0, y: -8, filter: 'blur(4px)' }}
                      animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                      transition={{ duration: 0.3, ease: [0.25, 0.46, 0.45, 0.94] }}
                      className="text-4xl font-bold text-content-primary tracking-tight"
                    >
                      ${price}
                    </motion.span>
                    <span className="text-sm text-content-tertiary">
                      {annual ? '/year' : '/mo'}
                    </span>
                  </div>

                  <ul className="space-y-3 mb-8 flex-1">
                    {plan.highlights.map((feature) => (
                      <li key={feature} className="flex items-start gap-2.5 text-sm text-content-secondary">
                        <Check className="h-4 w-4 text-accent shrink-0 mt-0.5" />
                        {feature}
                      </li>
                    ))}
                  </ul>

                  <div className="h-9">
                    {billingLoading && billingStatus === null ? (
                      <Button variant={ctaVariant} size="md" className="w-full opacity-40 animate-pulse pointer-events-none" aria-busy="true" aria-label="Loading plan information">
                        {plan.cta}
                      </Button>
                    ) : plan.id === 'business' && !isCurrent ? (
                      <a href="mailto:hello@tinyops.cc?subject=TinyOps%20Business%20Plan">
                        <Button variant={ctaVariant} size="md" className="w-full">{ctaLabel}</Button>
                      </a>
                    ) : (
                      <Button
                        variant={ctaVariant}
                        size="md"
                        className={cn('w-full', billingResolved && !stripeConfigured && 'pointer-events-none opacity-60')}
                        disabled={ctaDisabled}
                        loading={loading === plan.id}
                        onClick={() => {
                          if (!ctaDisabled) {
                            handleUpgrade(plan.id as Exclude<PlanType, 'free'>);
                          }
                        }}
                      >
                        {ctaLabel}
                      </Button>
                    )}
                  </div>
                </div>
              </ScrollFadeIn>
            );
          })}
          </div>
        </div>
      </section>

      {/* Trust Stats */}
      <section className="py-12 px-6 border-y border-edge/20">
        <div className="max-w-4xl mx-auto grid grid-cols-1 md:grid-cols-3 gap-8 md:gap-0 md:divide-x md:divide-edge/30 text-center">
          {[
            { value: '256-bit', label: 'AES-GCM encryption' },
            { value: '99.9%', label: 'Uptime guarantee' },
            { value: '0', label: 'Repo data stored' },
          ].map((stat) => (
            <div key={stat.label} className="px-8">
              <p className="text-2xl font-bold text-content-primary font-mono tracking-tight">{stat.value}</p>
              <p className="text-xs text-content-tertiary mt-1">{stat.label}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Feature Matrix */}
      <section className="py-20 px-6">
        <div className="max-w-5xl mx-auto">
          <ScrollFadeIn>
            <p className="text-sm font-medium text-accent mb-3 text-center">Compare</p>
            <h2 className="text-2xl md:text-3xl font-bold text-content-primary text-center tracking-tight mb-3">
              Everything included, at every level.
            </h2>
            <p className="text-sm text-content-tertiary text-center mb-12 max-w-lg mx-auto">
              All plans include the visual rule builder, YAML editor, rule templates, and all five integrations.
            </p>
          </ScrollFadeIn>

          <div className="rounded-2xl border border-edge/60 overflow-hidden">
            <div className="overflow-x-auto">
              <div className="min-w-[680px]">
                {/* Header */}
                <div className="grid grid-cols-[1.5fr_repeat(4,1fr)] bg-surface-secondary/40 border-b border-edge/40">
                  <div className="p-4" />
                  {PLANS.map((p) => (
                    <div key={p.id} className={cn(
                      'p-4 text-center border-l border-edge/30 flex flex-col items-center gap-0.5',
                      p.id === 'free' && 'bg-accent/[0.04]',
                    )}>
                      {p.id === 'free' && (
                        <span className="text-xs text-accent font-medium uppercase tracking-wide">Start here</span>
                      )}
                      <span className="text-sm font-semibold text-content-primary">{p.name}</span>
                    </div>
                  ))}
                </div>

                {/* Feature Groups */}
                {FEATURES.map((group) => (
                  <div key={group.category}>
                    <div className="grid grid-cols-[1.5fr_repeat(4,1fr)] border-b border-edge/30">
                      <div className="px-5 py-3 col-span-5 bg-surface-secondary/20">
                        <span className="text-xs font-semibold text-content-tertiary uppercase tracking-wider">{group.category}</span>
                      </div>
                    </div>
                    {group.items.map((item) => (
                      <div key={item.name} className="grid grid-cols-[1.5fr_repeat(4,1fr)] border-b border-edge/20 last:border-b-0">
                        <div className="px-5 py-3.5 flex items-center">
                          <span className="text-sm text-content-secondary">{item.name}</span>
                        </div>
                        {item.values.map((val, idx) => (
                          <div key={idx} className={cn(
                            'px-4 py-3.5 border-l border-edge/20 flex items-center justify-center',
                            idx === 0 && 'bg-accent/[0.02]',
                          )}>
                            {val === true ? (
                              <Check className="h-4 w-4 text-accent" />
                            ) : val === false ? (
                              <Minus className="h-4 w-4 text-content-tertiary/30" />
                            ) : (
                              <span className="text-sm text-content-secondary text-center">{val}</span>
                            )}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="py-20 px-6">
        <div className="max-w-2xl mx-auto">
          <ScrollFadeIn>
            <p className="text-sm font-medium text-accent mb-3 text-center">FAQ</p>
            <h2 className="text-2xl md:text-3xl font-bold text-content-primary text-center tracking-tight mb-12">
              Billing questions
            </h2>
          </ScrollFadeIn>

          <div className="space-y-px rounded-2xl overflow-hidden border border-edge/40">
            {BILLING_FAQS.map((faq, i) => {
              const isOpen = openFaq === i;
              return (
                <div key={i} className="bg-surface-secondary/20 border-b border-edge/20 last:border-b-0">
                  <button
                    id={`faq-trigger-${i}`}
                    onClick={() => setOpenFaq(isOpen ? null : i)}
                    aria-expanded={isOpen}
                    aria-controls={`faq-panel-${i}`}
                    className="flex items-center justify-between w-full px-6 py-5 text-left group"
                  >
                    <span className="text-sm font-medium text-content-primary pr-4 group-hover:text-accent transition-colors">{faq.q}</span>
                    <Plus className={cn(
                      'h-4 w-4 text-content-tertiary shrink-0 transition-transform duration-200',
                      isOpen && 'rotate-45 text-accent',
                    )} />
                  </button>
                  <AnimatePresence initial={false}>
                    {isOpen && (
                      <motion.div
                        id={`faq-panel-${i}`}
                        role="region"
                        aria-labelledby={`faq-trigger-${i}`}
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: prefersReducedMotion ? 0 : 0.25, ease: [0.25, 0.46, 0.45, 0.94] }}
                        className="overflow-hidden"
                      >
                        <p className="px-6 pb-5 text-sm text-content-tertiary leading-relaxed max-w-[60ch]">
                          {faq.a}
                        </p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Enterprise CTA */}
      <section className="py-20 px-6">
        <div className="max-w-3xl mx-auto">
          <ScrollFadeIn>
            <div className="rounded-3xl border border-edge/40 bg-gradient-to-br from-surface-secondary/60 to-surface-primary p-10 md:p-14 text-center relative overflow-hidden">
              <div
                className="absolute inset-0 opacity-[0.03] pointer-events-none"
                style={{
                  backgroundImage: 'radial-gradient(circle, rgb(var(--emerald-4)) 1px, transparent 1px)',
                  backgroundSize: '32px 32px',
                }}
              />
              <p className="text-sm font-medium text-accent mb-4 relative">Enterprise</p>
              <h3 className="text-2xl md:text-3xl font-bold text-content-primary mb-4 relative tracking-tight">
                Need custom limits?
              </h3>
              <p className="text-base text-content-tertiary mb-8 relative max-w-md mx-auto">
                Business plans include unlimited everything, SLA guarantees, and dedicated support tailored to your organization.
              </p>
              <a href="mailto:hello@tinyops.cc?subject=TinyOps%20Enterprise" className="relative inline-block">
                <Button variant="primary" size="lg">
                  Talk to us
                  <ArrowRight className="h-4 w-4 ml-2" />
                </Button>
              </a>
            </div>
          </ScrollFadeIn>
        </div>
      </section>

      <MarketingFooter />
      <Toaster
        theme="dark"
        position="top-center"
        toastOptions={{
          className: 'bg-surface-secondary border-edge text-content-primary text-sm',
        }}
      />
    </main>
  );
}
