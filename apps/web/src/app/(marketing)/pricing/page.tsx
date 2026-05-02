'use client';

import { useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { Check, Minus, ArrowLeft } from 'lucide-react';
import { ScrollFadeIn } from '@/components/motion/scroll-fade-in';
import { Logo } from '@/components/brand/logo';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const plans = [
  { id: 'free', name: 'Free', monthly: 0, annual: 0 },
  { id: 'pro', name: 'Pro', monthly: 19, annual: 190 },
  { id: 'team', name: 'Team', monthly: 49, annual: 490 },
  { id: 'business', name: 'Business', monthly: 99, annual: 990 },
];

const features = [
  { category: 'Rules', items: [
    { name: 'Maximum rules', values: ['5', '50', 'Unlimited', 'Unlimited'] },
    { name: 'Visual rule builder', values: [true, true, true, true] },
    { name: 'YAML editor', values: [true, true, true, true] },
    { name: 'Rule templates', values: [true, true, true, true] },
  ]},
  { category: 'Executions', items: [
    { name: 'Executions per day', values: ['100', '5,000', '25,000', 'Unlimited'] },
    { name: 'Execution log retention', values: ['30 days', '90 days', '90 days', '90 days'] },
    { name: 'Minimum poll interval', values: ['15 min', '5 min', '1 min', '1 min'] },
  ]},
  { category: 'Integrations', items: [
    { name: 'Connected integrations', values: ['2', '10', 'Unlimited', 'Unlimited'] },
    { name: 'GitHub', values: [true, true, true, true] },
    { name: 'Vercel', values: [true, true, true, true] },
    { name: 'Supabase', values: [true, true, true, true] },
    { name: 'Slack', values: [true, true, true, true] },
    { name: 'Email', values: [true, true, true, true] },
  ]},
  { category: 'Team', items: [
    { name: 'Team members', values: ['1', '3', 'Unlimited', 'Unlimited'] },
    { name: 'SSO / SAML', values: [false, false, false, 'Coming soon'] },
  ]},
  { category: 'Policies', items: [
    { name: 'Protected repos', values: ['1', '10', 'Unlimited', 'Unlimited'] },
    { name: 'Max policies', values: ['2', '20', 'Unlimited', 'Unlimited'] },
  ]},
  { category: 'Support', items: [
    { name: 'Community support', values: [true, true, true, true] },
    { name: 'Priority support', values: [false, true, true, true] },
    { name: 'Dedicated support', values: [false, false, false, true] },
    { name: 'SLA guarantee', values: [false, false, false, true] },
  ]},
];

function FeatureValue({ value }: { value: string | boolean }) {
  if (value === true) return <Check className="h-4 w-4 text-accent mx-auto" />;
  if (value === false) return <Minus className="h-4 w-4 text-content-tertiary/30 mx-auto" />;
  return <span className="text-sm text-content-secondary">{value}</span>;
}

export default function PricingPage() {
  const [annual, setAnnual] = useState(false);

  return (
    <main className="min-h-screen bg-surface-primary">
      <nav className="fixed top-0 inset-x-0 z-50 pt-3 px-4 md:px-6">
        <div className="max-w-4xl mx-auto flex items-center justify-between h-14 px-5 rounded-2xl border border-edge/20 bg-surface-primary/30 backdrop-blur-md">
          <Link href="/"><Logo size="sm" /></Link>
          <Link href="/" className="text-xs text-content-tertiary hover:text-content-secondary transition-colors flex items-center gap-1">
            <ArrowLeft className="h-3 w-3" />
            Home
          </Link>
        </div>
      </nav>

      <section className="pt-28 pb-16 px-6 text-center">
        <ScrollFadeIn>
          <Link href="/" className="inline-flex items-center gap-1.5 text-xs text-content-tertiary hover:text-content-secondary mb-8 transition-colors">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to home
          </Link>
          <h1 className="text-4xl md:text-5xl font-bold text-content-primary tracking-tight mb-4">
            Simple, transparent pricing
          </h1>
          <p className="text-lg text-content-secondary mb-8">Start free. Upgrade when you need more.</p>

          <div className="inline-flex items-center gap-3 rounded-full bg-surface-secondary border border-edge p-1">
            <button
              onClick={() => setAnnual(false)}
              className={cn(
                'rounded-full px-4 py-1.5 text-sm transition-all',
                !annual ? 'bg-accent text-surface-primary font-medium' : 'text-content-tertiary hover:text-content-secondary',
              )}
            >
              Monthly
            </button>
            <button
              onClick={() => setAnnual(true)}
              className={cn(
                'rounded-full px-4 py-1.5 text-sm transition-all',
                annual ? 'bg-accent text-surface-primary font-medium' : 'text-content-tertiary hover:text-content-secondary',
              )}
            >
              Annual
              <span className="ml-1.5 text-2xs opacity-75">Save 2 months</span>
            </button>
          </div>
        </ScrollFadeIn>
      </section>

      <section className="pb-8 px-6">
        <div className="max-w-5xl mx-auto grid grid-cols-4 gap-4">
          {plans.map((plan) => {
            const price = annual ? plan.annual : plan.monthly;
            const isPro = plan.id === 'pro';
            return (
              <ScrollFadeIn key={plan.id}>
                <div className={cn(
                  'relative rounded-xl border p-6 text-center',
                  isPro ? 'border-accent/40 bg-accent/[0.03] ring-1 ring-accent/20' : 'border-edge bg-surface-secondary/30',
                )}>
                  {isPro && (
                    <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-accent px-3 py-0.5 text-2xs font-semibold text-surface-primary">
                      Popular
                    </span>
                  )}
                  <h3 className="text-sm font-semibold text-content-primary mb-2">{plan.name}</h3>
                  <div className="flex items-baseline justify-center gap-1 mb-4">
                    <motion.span
                      key={price}
                      initial={{ opacity: 0, y: -8 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="text-3xl font-bold text-content-primary"
                    >
                      ${price}
                    </motion.span>
                    <span className="text-sm text-content-tertiary">
                      {plan.id === 'free' ? '' : annual ? '/year' : '/mo'}
                    </span>
                  </div>
                  <Button variant={isPro ? 'primary' : 'secondary'} size="md" className="w-full">
                    {plan.id === 'free' ? 'Get Started' : plan.id === 'business' ? 'Contact Sales' : 'Start Free Trial'}
                  </Button>
                </div>
              </ScrollFadeIn>
            );
          })}
        </div>
      </section>

      <section className="py-16 px-6">
        <div className="max-w-5xl mx-auto">
          <h2 className="text-lg font-semibold text-content-primary mb-8 text-center">Compare features</h2>
          <div className="rounded-xl border border-edge overflow-hidden">
            <div className="grid grid-cols-[1fr_repeat(4,120px)] gap-0">
              <div className="p-4 border-b border-edge" />
              {plans.map((p) => (
                <div key={p.id} className="p-4 border-b border-l border-edge text-center">
                  <span className="text-sm font-medium text-content-primary">{p.name}</span>
                </div>
              ))}
            </div>

            {features.map((group) => (
              <div key={group.category}>
                <div className="grid grid-cols-[1fr_repeat(4,120px)] gap-0">
                  <div className="px-4 py-2.5 bg-surface-secondary/50 border-b border-edge col-span-5">
                    <span className="text-2xs font-semibold text-content-tertiary uppercase tracking-wider">{group.category}</span>
                  </div>
                </div>
                {group.items.map((item) => (
                  <div key={item.name} className="grid grid-cols-[1fr_repeat(4,120px)] gap-0">
                    <div className="px-4 py-3 border-b border-edge">
                      <span className="text-sm text-content-secondary">{item.name}</span>
                    </div>
                    {item.values.map((val, i) => (
                      <div key={i} className="px-4 py-3 border-b border-l border-edge text-center">
                        <FeatureValue value={val} />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </section>
    </main>
  );
}
