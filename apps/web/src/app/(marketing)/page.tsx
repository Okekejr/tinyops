'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowRight, Plus } from 'lucide-react';
import { MarketingNav } from '@/components/marketing/marketing-nav';
import { MarketingFooter } from '@/components/marketing/marketing-footer';
import { GSAPReveal } from '@/components/motion/gsap-animations';
import { ScrollFeatures } from '@/components/marketing/scroll-features';
import { InteractiveHero } from '@/components/marketing/interactive-hero';
import { BentoProtect } from '@/components/marketing/bento-protect';
import { SectionAutomate } from '@/components/marketing/section-automate';
import { BentoGovern } from '@/components/marketing/bento-govern';
import { OptimizeCards } from '@/components/marketing/optimize-cards';
import { IntegrationGrid } from '@/components/marketing/integration-grid';
import { SecuritySection } from '@/components/marketing/security-section';
import { BeforeAfter } from '@/components/marketing/before-after';
import { CTABanner } from '@/components/marketing/cta-banner';
import { LandingUpdates } from '@/components/marketing/landing-updates';
import { cn } from '@/lib/utils';

/* ============================== HERO ============================== */

function ChangelogPill() {
  const [entry, setEntry] = useState<{ title: string; slug: string } | null>(null);

  useEffect(() => {
    fetch('/api/changelog/latest')
      .then((res) => res.json())
      .then((data) => { if (data?.title) setEntry(data); })
      .catch(() => void 0); // intentional: pill is non-critical
  }, []);

  if (!entry) return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: -10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
    >
      <Link
        href={`/changelog#${entry.slug}`}
        className="inline-flex items-center gap-2 rounded-full border border-edge/30 bg-surface-secondary/20 backdrop-blur-sm px-4 py-1.5 text-xs text-content-secondary hover:text-content-primary hover:border-edge/50 transition-colors"
      >
        <span className="text-accent font-medium">New</span>
        <span className="w-px h-3 bg-edge/30" />
        <span className="truncate max-w-[240px] md:max-w-[320px]">{entry.title}</span>
        <ArrowRight className="h-3 w-3 shrink-0 text-content-tertiary" />
      </Link>
    </motion.div>
  );
}


function Hero() {
  return (
    <section id="main-content" className="relative overflow-hidden pt-32 md:pt-40 pb-0 px-6">
      <div className="relative flex flex-col items-center text-center gap-6 mb-16 md:mb-20">
        <ChangelogPill />

        <motion.h1
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
          className="text-5xl md:text-7xl lg:text-8xl font-bold tracking-tight text-content-primary leading-[1.05]"
        >
          Automated guardrails
          <br />
          for your dev stack
        </motion.h1>

        <motion.p
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, delay: 0.2, ease: [0.16, 1, 0.3, 1] }}
          className="text-base md:text-lg text-content-tertiary max-w-xl mx-auto leading-relaxed"
        >
          Define rules in YAML. Connect GitHub, Vercel, Slack. TinyOps watches costs, PRs, and deploys while you ship.
        </motion.p>
      </div>

      {/* Interactive preview */}
      <motion.div
        initial={{ opacity: 0, y: 60 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 1, delay: 0.4, ease: [0.16, 1, 0.3, 1] }}
      >
        <InteractiveHero />
      </motion.div>
    </section>
  );
}



/* ============================== FAQ ============================== */

const faqs = [
  { q: 'What is TinyOps?', a: 'TinyOps lets you define simple rules that automate tasks across your dev stack. Think "GitHub Actions for everything that isn\'t CI/CD." Rules follow a trigger, condition, action pattern.' },
  { q: 'Do I need to write code?', a: 'No. Rules are defined in YAML or via a visual builder. TinyOps is declarative. You describe what should happen, not how.' },
  { q: 'Which integrations are supported?', a: 'GitHub, Vercel, Supabase, Slack, and Email at launch. More integrations ship based on user feedback.' },
  { q: 'Is my data secure?', a: 'All integration credentials are encrypted at rest with AES-256-GCM. We enforce tenant isolation on every API request. Your data never leaves your connected services.' },
  { q: 'Can I self-host TinyOps?', a: 'Not yet. Self-hosting support is planned for a future release. Currently, TinyOps runs on our managed infrastructure.' },
  { q: 'What happens if I exceed my plan limits?', a: 'Rule executions are skipped (not deleted) when you hit your daily limit. You can upgrade at any time to increase your limits.' },
  { q: 'How is this different from Zapier?', a: 'Zapier is a general-purpose automation tool. TinyOps is purpose-built for dev teams. It understands PRs, deployments, billing APIs, and merge policies natively. Rules are version-controlled YAML, not drag-and-drop flows.' },
  { q: 'What about GitHub Actions?', a: 'GitHub Actions runs CI/CD pipelines. TinyOps handles everything else. Cost monitoring, PR quality checks, deploy notifications, policy enforcement, and cross-service automation that doesn\'t belong in your CI config.' },
];

function FAQ() {
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <section id="faq" className="py-28 md:py-36 px-6">
      <div className="max-w-5xl mx-auto grid md:grid-cols-[320px_1fr] gap-16">
        <GSAPReveal className="md:sticky md:top-28 md:self-start">
          <p className="text-sm text-accent font-medium mb-4">FAQ</p>
          <h2 className="text-4xl md:text-5xl font-bold text-content-primary tracking-tighter leading-[0.95] mb-5">
            Questions?
            <br />
            Answers.
          </h2>
          <p className="text-sm text-content-tertiary leading-relaxed">
            Everything you need to know about TinyOps.
          </p>
        </GSAPReveal>

        <div className="space-y-px rounded-2xl overflow-hidden border border-edge/20">
          {faqs.map((faq) => (
            <button
              key={faq.q}
              onClick={() => setOpenId(openId === faq.q ? null : faq.q)}
              aria-expanded={openId === faq.q}
              className="w-full px-6 py-5 text-left bg-surface-secondary/5 border-b border-edge/15 last:border-b-0 transition-colors hover:bg-surface-secondary/15"
            >
              <div className="flex items-start justify-between gap-4">
                <span className="text-sm font-medium text-content-primary">{faq.q}</span>
                <Plus className={cn(
                  'h-4 w-4 shrink-0 transition-all duration-200 text-content-tertiary',
                  openId === faq.q && 'rotate-45 text-accent'
                )} />
              </div>
              <AnimatePresence initial={false}>
                {openId === faq.q && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ height: { duration: 0.35, ease: [0.16, 1, 0.3, 1] }, opacity: { duration: 0.25 } }}
                    className="overflow-hidden"
                  >
                    <p className="text-sm text-content-tertiary leading-relaxed mt-3 pr-10 max-w-[55ch]">{faq.a}</p>
                  </motion.div>
                )}
              </AnimatePresence>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ============================== PAGE ============================== */

const homeNavLinks = [
  { href: '/pricing', label: 'Pricing' },
  { href: '/changelog', label: 'Changelog' },
  { href: 'https://docs.tinyops.cc', label: 'Docs' },
];

export default function HomePage() {
  return (
    <main className="min-h-screen bg-surface-primary">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-[100] focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-surface-primary">
        Skip to main content
      </a>

      <MarketingNav links={homeNavLinks} />

      <Hero />
      <ScrollFeatures />

      {/* Problem statement */}
      <BeforeAfter />

      {/* Feature deep dives */}
      <div id="features">
        <BentoProtect />
        <SectionAutomate />
        <BentoGovern />
        <OptimizeCards />
      </div>

      {/* Ecosystem */}
      <IntegrationGrid />
      <SecuritySection />

      {/* Recent updates */}
      <LandingUpdates />

      {/* Close */}
      <FAQ />
      <CTABanner />
      <MarketingFooter />
    </main>
  );
}
