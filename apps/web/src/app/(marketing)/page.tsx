'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import {
  Clock,
  ChevronDown,
  ArrowRight,
  Check,
  Menu,
  X,
  FileCode,
  Play,
  Github,
} from 'lucide-react';
import { RevealHeading } from '@/components/motion/reveal-heading';
import { ScrollFadeIn, ScrollStaggerList, ScrollStaggerItem } from '@/components/motion/scroll-fade-in';
import { GSAPReveal, GSAPStagger, GSAPCounter, GSAPGradientReveal } from '@/components/motion/gsap-animations';
import { MagneticButton } from '@/components/motion/magnetic-button';
import { HeroMockup } from '@/components/marketing/hero-mockup';
import { BentoProtect } from '@/components/marketing/bento-protect';
import { SectionAutomate } from '@/components/marketing/section-automate';
import { BentoGovern } from '@/components/marketing/bento-govern';
import { OptimizeCards } from '@/components/marketing/optimize-cards';
import { IntegrationGrid } from '@/components/marketing/integration-grid';
import { SecuritySection } from '@/components/marketing/security-section';
import { BeforeAfter } from '@/components/marketing/before-after';
import { CTABanner } from '@/components/marketing/cta-banner';
import { Logo } from '@/components/brand/logo';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/* ============================== DATA ============================== */

const plans = [
  { name: 'Free', price: '$0', period: 'forever', desc: 'For solo devs exploring automation.', features: ['5 rules', '100 executions/day', '3 integrations', 'Community support'], cta: 'Get Started', highlighted: false },
  { name: 'Pro', price: '$19', period: '/mo', desc: 'For developers who ship fast.', features: ['50 rules', '5,000 executions/day', '10 integrations', 'Priority support', 'Shadow mode'], cta: 'Start Free Trial', highlighted: true },
  { name: 'Team', price: '$49', period: '/mo', desc: 'For teams that need governance.', features: ['Unlimited rules', '25,000 executions/day', 'Unlimited integrations', 'Team members', '1-min polling', 'Approval workflows'], cta: 'Start Free Trial', highlighted: false },
  { name: 'Business', price: '$99', period: '/mo', desc: 'For orgs with compliance needs.', features: ['Everything in Team', 'Unlimited executions', 'SSO (coming soon)', 'Dedicated support', 'SLA guarantee', 'Audit log export'], cta: 'Contact Sales', highlighted: false },
];

const faqs = [
  { q: 'What is TinyOps?', a: 'TinyOps lets you define simple rules that automate tasks across your dev stack. Think "GitHub Actions for everything that isn\'t CI/CD." Rules follow a trigger → condition → action pattern.' },
  { q: 'Do I need to write code?', a: 'No. Rules are defined in YAML or via a visual builder. TinyOps is declarative — you describe what should happen, not how.' },
  { q: 'Which integrations are supported?', a: 'GitHub, Vercel, Supabase, Slack, and Email at launch. More integrations are on the roadmap based on user feedback.' },
  { q: 'Is my data secure?', a: 'All integration credentials are encrypted at rest with AES-256-GCM. We enforce tenant isolation on every API request. Your data never leaves your connected services.' },
  { q: 'Can I self-host TinyOps?', a: 'Not yet. Self-hosting support is planned for a future release. Currently, TinyOps runs on our managed infrastructure.' },
  { q: 'What happens if I exceed my plan limits?', a: 'Rule executions are skipped (not deleted) when you hit your daily limit. You can upgrade at any time to increase your limits.' },
  { q: 'How is this different from Zapier?', a: 'Zapier is a general-purpose automation tool. TinyOps is purpose-built for dev teams — it understands PRs, deployments, billing APIs, and merge policies natively. Rules are version-controlled YAML, not drag-and-drop flows.' },
  { q: 'What about GitHub Actions?', a: 'GitHub Actions runs CI/CD pipelines. TinyOps handles everything else — cost monitoring, PR quality checks, deploy notifications, policy enforcement, and cross-service automation that doesn\'t belong in your CI config.' },
];

const blurIn = (delay: number) => ({
  initial: { opacity: 0, y: 30, filter: 'blur(8px)' },
  animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
  transition: { duration: 0.8, delay, ease: [0.16, 1, 0.3, 1] as const },
});

/* ============================== HERO ============================== */

function Hero() {
  return (
    <section id="main-content" className="relative overflow-hidden pt-32 md:pt-40 pb-20 md:pb-28 px-6">
      <div className="absolute bg-perspective-grid" style={{ inset: '-50%' }} />
      <div
        className="absolute pointer-events-none glow-breathe"
        style={{ top: '30%', left: '50%', width: 900, height: 900, borderRadius: '50%', background: 'radial-gradient(circle at center, rgb(var(--emerald-3) / 0.08) 0%, transparent 60%)', transform: 'translateX(-50%)' }}
      />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgb(var(--emerald-1)/0.18),transparent_55%)]" />

      <div className="relative max-w-6xl mx-auto">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 lg:gap-16 items-center">
          <div>
            <motion.div {...blurIn(0)} className="inline-flex items-center gap-2 rounded-full bg-accent/10 border border-accent/20 px-3.5 py-1 mb-6">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-accent opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-accent" />
              </span>
              <span className="text-xs text-accent font-medium">Now in beta</span>
            </motion.div>

            <motion.h1 {...blurIn(0.1)} className="text-4xl md:text-5xl lg:text-6xl font-bold tracking-tight text-content-primary leading-[1.08] mb-6">
              Automated guardrails{' '}
              <span className="text-accent">for your dev stack</span>
            </motion.h1>

            <motion.p {...blurIn(0.3)} className="text-base md:text-lg text-content-secondary max-w-lg mb-8 leading-relaxed">
              Monitor costs. Enforce PR standards. Automate notifications. All defined in YAML, all version-controlled, all running while you sleep.
            </motion.p>

            <motion.div {...blurIn(0.5)} className="flex flex-wrap items-center gap-4">
              <MagneticButton>
                <Link href="/signup">
                  <Button size="lg" className="text-base px-8 h-12 shadow-lg shadow-accent/10">
                    Get Started Free
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                </Link>
              </MagneticButton>
              <MagneticButton strength={0.2}>
                <a href="https://docs.tinyops.cc" target="_blank" rel="noopener noreferrer" className="text-sm text-content-secondary hover:text-content-primary transition-colors flex items-center gap-1.5">
                  Read the docs
                  <ArrowRight className="h-3.5 w-3.5" />
                </a>
              </MagneticButton>
            </motion.div>
          </div>

          <motion.div
            initial={{ opacity: 0, y: 40, scale: 0.94, filter: 'blur(10px)' }}
            animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
            transition={{ duration: 1, delay: 0.5, ease: [0.16, 1, 0.3, 1] }}
          >
            <GSAPGradientReveal className="glow-animated rounded-2xl">
              <HeroMockup />
            </GSAPGradientReveal>
          </motion.div>
        </div>
      </div>
    </section>
  );
}

/* ============================== STATS ============================== */

function HeroStats() {
  return (
    <section className="py-14 px-6 border-y border-edge/30">
      <div className="max-w-4xl mx-auto grid grid-cols-2 md:grid-cols-4 gap-6 md:gap-8 text-center">
        {[
          { target: 5, label: 'Integrations' },
          { target: 3, label: 'Trigger types' },
          { target: 6, label: 'Protection packs' },
          { target: 100, suffix: '%', label: 'Declarative' },
        ].map((stat) => (
          <div key={stat.label}>
            <GSAPCounter target={stat.target} suffix={stat.suffix || ''} className="text-3xl md:text-4xl font-bold text-content-primary tabular-nums" />
            <p className="text-xs text-content-tertiary mt-1.5">{stat.label}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ============================== HOW IT WORKS ============================== */

function HowItWorks() {
  const steps = [
    {
      num: '01', icon: FileCode, title: 'Define your rules',
      desc: 'Write a YAML file or use the visual builder. Pick a trigger, set conditions, and choose actions.',
      visual: (
        <div className="rounded-lg border border-edge bg-surface-primary/50 p-3 font-mono text-[10px] text-content-secondary leading-relaxed">
          <div><span className="text-accent">name</span>: cost-guard</div>
          <div><span className="text-accent">trigger</span>:</div>
          <div>{'  '}<span className="text-content-tertiary">type</span>: schedule</div>
          <div><span className="text-accent">condition</span>:</div>
          <div>{'  '}<span className="text-content-tertiary">check</span>: billing.mtd &gt; 50</div>
          <div><span className="text-accent">action</span>:</div>
          <div>{'  '}<span className="text-content-tertiary">method</span>: slack.send</div>
        </div>
      ),
    },
    {
      num: '02', icon: Play, title: 'Connect your stack',
      desc: 'Plug in GitHub, Vercel, Supabase, Slack, and Email. TinyOps handles auth, polling, and webhooks.',
      visual: (
        <div className="rounded-lg border border-edge bg-surface-primary/50 p-3 space-y-1.5">
          {[{ name: 'GitHub', on: true }, { name: 'Vercel', on: true }, { name: 'Slack', on: true }, { name: 'Supabase', on: false }].map((i) => (
            <div key={i.name} className="flex items-center justify-between text-[10px]">
              <span className="text-content-primary">{i.name}</span>
              <span className={i.on ? 'text-[#28c840]' : 'text-content-tertiary'}>{i.on ? '● Connected' : '○ Not connected'}</span>
            </div>
          ))}
        </div>
      ),
    },
    {
      num: '03', icon: Check, title: 'Relax. It’s handled.',
      desc: 'Rules run automatically. View execution logs, track success rates, and get notified when something needs attention.',
      visual: (
        <div className="rounded-lg border border-edge bg-surface-primary/50 p-3 space-y-1.5">
          {[
            { text: 'cost-guard → $42 OK', s: 'success' as const },
            { text: 'pr-tests → comment posted', s: 'success' as const },
            { text: 'stale-pr → #eng notified', s: 'warning' as const },
          ].map((log, idx) => (
            <div key={idx} className="flex items-center gap-2 text-[10px]">
              <div className={cn('h-1.5 w-1.5 rounded-full shrink-0', log.s === 'success' ? 'bg-[#28c840]' : 'bg-[#febc2e]')} />
              <span className="text-content-secondary">{log.text}</span>
            </div>
          ))}
        </div>
      ),
    },
  ];

  return (
    <section id="how-it-works" className="py-24 md:py-32 px-6">
      <div className="max-w-6xl mx-auto">
        <GSAPReveal className="text-center mb-16 md:mb-20">
          <p className="text-sm text-accent font-medium uppercase tracking-wider mb-4">How it works</p>
          <h2 className="text-3xl md:text-5xl font-bold text-content-primary tracking-tight">Three steps. That&apos;s it.</h2>
        </GSAPReveal>
        <GSAPStagger className="grid grid-cols-1 md:grid-cols-3 gap-6" stagger={0.15}>
          {steps.map((step) => (
            <div key={step.num} className="group relative rounded-2xl border border-edge bg-surface-secondary/20 p-6 transition-all hover:border-accent/20 hover:bg-surface-secondary/30">
              <div className="flex items-center gap-3 mb-4">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent/10 border border-accent/20 group-hover:bg-accent/15 transition-colors">
                  <step.icon className="h-4.5 w-4.5 text-accent" />
                </div>
                <span className="section-number text-base">{step.num}</span>
              </div>
              <h3 className="text-base font-semibold text-content-primary mb-2">{step.title}</h3>
              <p className="text-sm text-content-tertiary leading-relaxed mb-4">{step.desc}</p>
              {step.visual}
            </div>
          ))}
        </GSAPStagger>
      </div>
    </section>
  );
}

/* ============================== PRICING ============================== */

function Pricing() {
  return (
    <section id="pricing" className="py-24 md:py-32 px-6 bg-surface-secondary/20 border-y border-edge/30">
      <div className="max-w-5xl mx-auto">
        <GSAPReveal className="text-center mb-16">
          <p className="text-sm text-accent font-medium uppercase tracking-wider mb-4">Pricing</p>
          <h2 className="text-3xl md:text-5xl font-bold text-content-primary tracking-tight mb-4">Start free. Scale when ready.</h2>
          <p className="text-sm text-content-secondary max-w-lg mx-auto">All plans include a 14-day Pro trial. No credit card required.</p>
        </GSAPReveal>
        <GSAPStagger className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4" stagger={0.1}>
          {plans.map((plan) => (
            <div key={plan.name} className={cn(
              'relative rounded-2xl border p-6 flex flex-col h-full transition-all',
              plan.highlighted
                ? 'border-accent/40 bg-accent/[0.04] ring-1 ring-accent/20 scale-[1.02] shadow-lg shadow-accent/5'
                : 'border-edge bg-surface-primary/40 hover:border-edge-secondary hover:bg-surface-secondary/20',
            )}>
              {plan.highlighted && <div className="absolute -top-px inset-x-0 h-0.5 bg-gradient-to-r from-transparent via-accent to-transparent" />}
              <div className="mb-4">
                <h3 className="text-sm font-semibold text-content-primary">{plan.name}</h3>
                <p className="text-2xs text-content-tertiary mt-0.5">{plan.desc}</p>
              </div>
              <div className="flex items-baseline gap-0.5 mb-5">
                <span className="text-4xl font-bold text-content-primary tracking-tight">{plan.price}</span>
                <span className="text-sm text-content-tertiary">{plan.period}</span>
              </div>
              <ul className="space-y-2.5 mb-6 flex-1">
                {plan.features.map((f) => (
                  <li key={f} className="flex items-center gap-2 text-xs text-content-secondary">
                    <Check className="h-3.5 w-3.5 text-accent shrink-0" />
                    {f}
                  </li>
                ))}
              </ul>
              {plan.name === 'Business' ? (
                <a href="mailto:hello@tinyops.cc?subject=TinyOps%20Business%20Plan">
                  <Button variant="secondary" size="md" className="w-full">{plan.cta}</Button>
                </a>
              ) : (
                <Link href={`/signup${plan.name !== 'Free' ? `?plan=${plan.name.toLowerCase()}` : ''}`}>
                  <Button variant={plan.highlighted ? 'primary' : 'secondary'} size="md" className="w-full">
                    {plan.cta}
                    {plan.highlighted && <ArrowRight className="h-3.5 w-3.5" />}
                  </Button>
                </Link>
              )}
            </div>
          ))}
        </GSAPStagger>
      </div>
    </section>
  );
}

/* ============================== FAQ (Sticky Sidebar) ============================== */

function FAQ() {
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <section id="faq" className="py-24 md:py-32 px-6">
      <div className="max-w-5xl mx-auto grid md:grid-cols-[280px_1fr] gap-12">
        <div className="md:sticky md:top-24 md:self-start">
          <span className="section-number">FAQ</span>
          <h2 className="text-3xl md:text-4xl font-bold text-content-primary tracking-tight leading-[1.1] mt-3 mb-4">
            Questions?<br />Answers.
          </h2>
          <p className="text-sm text-content-tertiary leading-relaxed">
            Everything you need to know about TinyOps.
          </p>
        </div>

        <div className="space-y-2">
          {faqs.map((faq) => (
            <button
              key={faq.q}
              onClick={() => setOpenId(openId === faq.q ? null : faq.q)}
              aria-expanded={openId === faq.q}
              className={cn(
                'w-full rounded-xl border p-5 text-left transition-all',
                openId === faq.q ? 'border-accent/20 bg-accent/[0.02]' : 'border-edge hover:border-edge-secondary hover:bg-surface-secondary/20',
              )}
            >
              <div className="flex items-start justify-between gap-4">
                <span className="text-sm font-medium text-content-primary">{faq.q}</span>
                <div className={cn(
                  'flex h-6 w-6 items-center justify-center rounded-md shrink-0 transition-all',
                  openId === faq.q ? 'bg-accent/10 rotate-45' : 'bg-surface-secondary'
                )}>
                  <span className={cn('text-lg font-light leading-none transition-colors', openId === faq.q ? 'text-accent' : 'text-content-tertiary')}>
                    +
                  </span>
                </div>
              </div>
              <AnimatePresence initial={false}>
                {openId === faq.q && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ height: { duration: 0.4, ease: [0.16, 1, 0.3, 1] }, opacity: { duration: 0.3 } }}
                    className="overflow-hidden"
                  >
                    <p className="text-sm text-content-tertiary leading-relaxed mt-3 pr-10">{faq.a}</p>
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

/* ============================== FOOTER ============================== */

const footerLinks = {
  Product: [
    { label: 'Features', href: '#features' },
    { label: 'Pricing', href: '#pricing' },
    { label: 'How It Works', href: '#how-it-works' },
    { label: 'Documentation', href: 'https://docs.tinyops.cc' },
  ],
  Company: [
    { label: 'Terms', href: '/terms' },
    { label: 'Privacy', href: '/privacy' },
  ],
};

function Footer() {
  return (
    <footer className="border-t border-edge/30 py-16 px-6">
      <div className="max-w-6xl mx-auto">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-10 mb-12">
          <div className="md:col-span-2">
            <Logo size="sm" className="mb-4" />
            <p className="text-xs text-content-tertiary max-w-xs leading-relaxed">
              Policy enforcement and automation for engineering teams. Define trigger &rarr; condition &rarr; action rules across your dev stack.
            </p>
          </div>
          {Object.entries(footerLinks).map(([title, links]) => (
            <div key={title}>
              <h4 className="text-xs font-semibold text-content-primary mb-3">{title}</h4>
              <ul className="space-y-2">
                {links.map((link) => (
                  <li key={link.label}>
                    <Link href={link.href} className="text-xs text-content-tertiary hover:text-content-secondary transition-colors">{link.label}</Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="flex flex-col md:flex-row items-center justify-between gap-4 pt-8 border-t border-edge/30">
          <div className="flex items-center gap-4 text-2xs text-content-tertiary">
            <div className="flex items-center gap-1.5">
              <span className="flex h-2 w-2 rounded-full bg-accent" />
              <span>Operational</span>
            </div>
            <span>&copy; 2026 TinyOps</span>
          </div>
          <a href="https://github.com/Okekejr/tinyops" target="_blank" rel="noopener noreferrer" className="text-content-tertiary hover:text-content-secondary transition-colors">
            <Github className="h-4 w-4" />
            <span className="sr-only">GitHub</span>
          </a>
        </div>
      </div>
    </footer>
  );
}

/* ============================== NAV + PAGE ============================== */

const navLinks = [
  { href: '#features', label: 'Features' },
  { href: '#how-it-works', label: 'How It Works' },
  { href: '#pricing', label: 'Pricing' },
  { href: 'https://docs.tinyops.cc', label: 'Docs' },
];

export default function HomePage() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const prefersReducedMotion = useReducedMotion();
  const menuRef = useRef<HTMLElement>(null);
  const hamburgerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    document.body.style.overflow = 'hidden';
    const closeBtn = menuRef.current?.querySelector<HTMLButtonElement>('[aria-label="Close menu"]');
    closeBtn?.focus();
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setMobileMenuOpen(false); return; }
      if (e.key === 'Tab' && menuRef.current) {
        const focusable = menuRef.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input, [tabindex]:not([tabindex="-1"])');
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener('keydown', handler);
    return () => { document.body.style.overflow = ''; window.removeEventListener('keydown', handler); hamburgerRef.current?.focus(); };
  }, [mobileMenuOpen]);

  useEffect(() => {
    const handler = () => setScrolled(window.scrollY > 20);
    window.addEventListener('scroll', handler, { passive: true });
    return () => window.removeEventListener('scroll', handler);
  }, []);

  return (
    <main className="min-h-screen bg-surface-primary">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-[100] focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-surface-primary">
        Skip to main content
      </a>

      <nav className="fixed top-0 inset-x-0 z-50 pt-3 px-4 md:px-6">
        <div className={cn(
          'max-w-4xl mx-auto flex items-center justify-between h-14 px-5 rounded-2xl border backdrop-blur-md transition-all duration-300',
          scrolled ? 'border-edge/60 bg-surface-primary/70 shadow-lg shadow-black/10' : 'border-edge/20 bg-surface-primary/30'
        )}>
          <Link href="/"><Logo size="sm" /></Link>
          <div className="hidden md:flex items-center gap-1">
            {navLinks.map((link) => (
              <Link key={link.href} href={link.href} className="px-3 py-1.5 rounded-md text-sm text-content-tertiary hover:text-content-primary hover:bg-surface-secondary/50 transition-all">
                {link.label}
              </Link>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <Link href="/login" className="hidden md:block text-sm text-content-secondary hover:text-content-primary transition-colors">Log In</Link>
            <Link href="/signup" className="hidden md:block">
              <Button size="sm" className="shadow-sm shadow-accent/10">Get Started</Button>
            </Link>
            <button ref={hamburgerRef} onClick={() => setMobileMenuOpen(true)} className="md:hidden flex h-9 w-9 items-center justify-center rounded-md hover:bg-surface-tertiary transition-colors" aria-label="Open navigation menu" aria-expanded={mobileMenuOpen}>
              <Menu className="h-4 w-4 text-content-primary" />
            </button>
          </div>
        </div>
      </nav>

      <AnimatePresence>
        {mobileMenuOpen && (
          <>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} className="fixed inset-0 bg-surface-primary/60 backdrop-blur-sm z-50 md:hidden" onClick={() => setMobileMenuOpen(false)} aria-hidden="true" />
            <motion.nav ref={menuRef} initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={prefersReducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 300, damping: 30 }} className="fixed top-0 right-0 bottom-0 w-72 bg-surface-primary border-l border-edge z-50 p-6 flex flex-col md:hidden" aria-label="Mobile navigation">
              <div className="flex items-center justify-between mb-8">
                <Logo size="xs" />
                <button onClick={() => setMobileMenuOpen(false)} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-surface-tertiary" aria-label="Close menu"><X className="h-4 w-4" /></button>
              </div>
              <div className="flex flex-col gap-1 flex-1">
                {navLinks.map(link => (
                  <Link key={link.href} href={link.href} onClick={() => setMobileMenuOpen(false)} className="flex items-center h-12 px-3 rounded-lg text-sm text-content-secondary hover:text-content-primary hover:bg-surface-secondary transition-colors">{link.label}</Link>
                ))}
              </div>
              <div className="flex flex-col gap-3 pt-6 border-t border-edge">
                <Link href="/login"><Button variant="ghost" className="w-full">Log In</Button></Link>
                <Link href="/signup"><Button className="w-full">Get Started</Button></Link>
              </div>
            </motion.nav>
          </>
        )}
      </AnimatePresence>

      <Hero />
      <HeroStats />
      <BeforeAfter />
      <BentoProtect />
      <SectionAutomate />
      <BentoGovern />
      <OptimizeCards />
      <IntegrationGrid />
      <SecuritySection />
      <HowItWorks />
      <Pricing />
      <FAQ />
      <CTABanner />
      <Footer />
    </main>
  );
}
