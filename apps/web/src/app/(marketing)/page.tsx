'use client';

import { useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  Zap,
  Github,
  Triangle,
  Database,
  MessageSquare,
  Mail,
  Clock,
  Webhook,
  RefreshCw,
  ChevronDown,
  ArrowRight,
  Check,
} from 'lucide-react';
import { RevealHeading } from '@/components/motion/reveal-heading';
import { ScrollFadeIn, ScrollStaggerList, ScrollStaggerItem } from '@/components/motion/scroll-fade-in';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const exampleRules = [
  {
    id: 'cost',
    label: 'Cost Alert',
    yaml: `name: vercel-cost-guard
trigger:
  type: schedule
  cron: "0 9 * * *"
condition:
  provider: vercel
  check: billing.mtd
  operator: gt
  value: 50
action:
  provider: slack
  method: send_message
  params:
    channel: "#alerts"
    message: "Vercel bill hit \${{condition.result}}"`,
  },
  {
    id: 'pr',
    label: 'PR Check',
    yaml: `name: pr-without-tests
trigger:
  type: webhook
  event: github.pull_request.opened
condition:
  provider: github
  check: pr.files
  operator: none_match
  value: "*.test.*"
action:
  provider: github
  method: pr_comment
  params:
    body: "This PR has no test files."`,
  },
  {
    id: 'db',
    label: 'DB Monitor',
    yaml: `name: supabase-row-limit
trigger:
  type: poll
  interval: "1h"
condition:
  provider: supabase
  check: table.users.count
  operator: gt
  value: 10000
action:
  provider: email
  method: send
  params:
    to: "{{org.owner.email}}"
    subject: "Scaling alert"`,
  },
];

const plans = [
  { name: 'Free', price: '$0', period: 'forever', features: ['5 rules', '100 executions/day', '2 integrations'], cta: 'Get Started', highlighted: false },
  { name: 'Pro', price: '$19', period: '/month', features: ['50 rules', '5,000 executions/day', '10 integrations', 'Priority support'], cta: 'Start Free Trial', highlighted: true },
  { name: 'Team', price: '$49', period: '/month', features: ['Unlimited rules', '25,000 executions/day', 'Unlimited integrations', 'Team members', '1-min polling'], cta: 'Start Free Trial', highlighted: false },
  { name: 'Business', price: '$99', period: '/month', features: ['Everything in Team', 'Unlimited executions', 'SSO (coming soon)', 'Dedicated support', 'SLA guarantee'], cta: 'Contact Sales', highlighted: false },
];

const faqs = [
  { q: 'What is TinyOps?', a: 'TinyOps lets you define simple rules that automate tasks across your dev stack. Think "GitHub Actions for everything that isn\'t CI/CD." Rules follow a trigger → condition → action pattern.' },
  { q: 'Do I need to write code?', a: 'No. Rules are defined in YAML or via a visual builder. TinyOps is declarative — you describe what should happen, not how. No custom code execution in v1.' },
  { q: 'Which integrations are supported?', a: 'GitHub, Vercel, Supabase, Slack, and Email at launch. More integrations are on the roadmap based on user feedback.' },
  { q: 'Is my data secure?', a: 'All integration credentials are encrypted at rest with AES-256-GCM. We enforce tenant isolation on every API request. Your data never leaves your connected services.' },
  { q: 'Can I self-host TinyOps?', a: 'Not yet. Self-hosting support is planned for a future release. Currently, TinyOps runs on our managed infrastructure.' },
  { q: 'What happens if I exceed my plan limits?', a: 'Rule executions are skipped (not deleted) when you hit your daily limit. You can upgrade at any time to increase your limits.' },
];

function Hero() {
  return (
    <section className="relative overflow-hidden pt-32 pb-24 px-6">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgb(var(--accent)/0.08),transparent_60%)]" />
      <div className="relative max-w-4xl mx-auto text-center">
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="inline-flex items-center gap-2 rounded-full bg-accent/10 border border-accent/20 px-3 py-1 mb-8"
        >
          <Zap className="h-3.5 w-3.5 text-accent" />
          <span className="text-xs text-accent font-medium">Now in beta — free to get started</span>
        </motion.div>

        <RevealHeading
          as="h1"
          text="Simple rules for your dev workflow"
          className="text-5xl md:text-7xl font-bold tracking-tight text-content-primary leading-[1.1] mb-6"
        />

        <ScrollFadeIn delay={0.3}>
          <p className="text-lg md:text-xl text-content-secondary max-w-2xl mx-auto mb-10 leading-relaxed">
            Define trigger → condition → action rules across your dev stack.
            Monitor costs, enforce standards, and automate notifications — all in YAML.
          </p>
        </ScrollFadeIn>

        <ScrollFadeIn delay={0.5}>
          <div className="flex items-center justify-center gap-4">
            <Link href="/signup">
              <Button size="lg" className="text-base px-8 h-12">
                Get Started Free
                <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
            <Link href="#how-it-works">
              <Button variant="secondary" size="lg" className="text-base px-8 h-12">
                See How It Works
              </Button>
            </Link>
          </div>
        </ScrollFadeIn>

        <ScrollFadeIn delay={0.7} className="mt-16">
          <div className="relative max-w-lg mx-auto">
            <div className="rounded-xl border border-edge bg-surface-secondary/80 backdrop-blur-sm overflow-hidden">
              <div className="flex items-center gap-1.5 px-4 py-2.5 border-b border-edge">
                <div className="h-2.5 w-2.5 rounded-full bg-content-tertiary/30" />
                <div className="h-2.5 w-2.5 rounded-full bg-content-tertiary/30" />
                <div className="h-2.5 w-2.5 rounded-full bg-content-tertiary/30" />
                <span className="ml-2 text-2xs text-content-tertiary font-mono">rule.yaml</span>
              </div>
              <pre className="p-5 text-sm font-mono text-content-secondary leading-relaxed text-left">
                <span className="text-accent">name</span>: vercel-cost-guard{'\n'}
                <span className="text-accent">trigger</span>:{'\n'}
                {'  '}<span className="text-content-tertiary">type</span>: schedule{'\n'}
                {'  '}<span className="text-content-tertiary">cron</span>: <span className="text-warning">&quot;0 9 * * *&quot;</span>{'\n'}
                <span className="text-accent">condition</span>:{'\n'}
                {'  '}<span className="text-content-tertiary">provider</span>: vercel{'\n'}
                {'  '}<span className="text-content-tertiary">check</span>: billing.mtd{'\n'}
                {'  '}<span className="text-content-tertiary">operator</span>: gt{'\n'}
                {'  '}<span className="text-content-tertiary">value</span>: <span className="text-success">50</span>{'\n'}
                <span className="text-accent">action</span>:{'\n'}
                {'  '}<span className="text-content-tertiary">provider</span>: slack{'\n'}
                {'  '}<span className="text-content-tertiary">method</span>: send_message
              </pre>
            </div>
          </div>
        </ScrollFadeIn>
      </div>
    </section>
  );
}

function Problem() {
  const problems = [
    { icon: '💸', title: 'Vercel cost alerts', desc: 'Cron job that checks billing API and posts to Slack' },
    { icon: '🧪', title: 'PR quality checks', desc: 'GitHub webhook that comments when tests are missing' },
    { icon: '📊', title: 'Database monitors', desc: 'Polling script that watches table row counts' },
  ];

  return (
    <section className="py-24 px-6 border-t border-edge">
      <div className="max-w-4xl mx-auto">
        <ScrollFadeIn>
          <p className="text-sm text-accent font-medium uppercase tracking-wider mb-4">The problem</p>
          <h2 className="text-3xl md:text-4xl font-bold text-content-primary tracking-tight mb-6">
            You&apos;re already hacking together scripts for this
          </h2>
          <p className="text-lg text-content-secondary mb-12 max-w-2xl">
            Every team has a pile of cron jobs, webhooks, and Zapier hacks duct-taped together. TinyOps replaces all of them with one clean abstraction.
          </p>
        </ScrollFadeIn>
        <ScrollStaggerList className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {problems.map((p) => (
            <ScrollStaggerItem key={p.title}>
              <div className="rounded-xl border border-edge p-6 bg-surface-secondary/30 hover:bg-surface-secondary/50 transition-colors">
                <span className="text-2xl mb-3 block">{p.icon}</span>
                <h3 className="text-sm font-semibold text-content-primary mb-1">{p.title}</h3>
                <p className="text-xs text-content-tertiary leading-relaxed">{p.desc}</p>
              </div>
            </ScrollStaggerItem>
          ))}
        </ScrollStaggerList>
      </div>
    </section>
  );
}

function HowItWorks() {
  const steps = [
    { num: '01', icon: Clock, title: 'Define a trigger', desc: 'Schedule, webhook, or poll — choose when your rule runs.' },
    { num: '02', icon: Zap, title: 'Set a condition', desc: 'Check a value from any connected integration. Optional.' },
    { num: '03', icon: ArrowRight, title: 'Pick an action', desc: 'Send a Slack message, create an issue, send an email.' },
  ];

  return (
    <section id="how-it-works" className="py-24 px-6 bg-surface-secondary/30 border-y border-edge">
      <div className="max-w-4xl mx-auto">
        <ScrollFadeIn>
          <p className="text-sm text-accent font-medium uppercase tracking-wider mb-4">How it works</p>
          <h2 className="text-3xl md:text-4xl font-bold text-content-primary tracking-tight mb-16">
            Three steps. That&apos;s it.
          </h2>
        </ScrollFadeIn>
        <ScrollStaggerList className="grid grid-cols-1 md:grid-cols-3 gap-8">
          {steps.map((s) => (
            <ScrollStaggerItem key={s.num}>
              <div>
                <span className="text-5xl font-bold text-accent/20 block mb-4">{s.num}</span>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent/10 mb-4">
                  <s.icon className="h-5 w-5 text-accent" />
                </div>
                <h3 className="text-base font-semibold text-content-primary mb-2">{s.title}</h3>
                <p className="text-sm text-content-tertiary leading-relaxed">{s.desc}</p>
              </div>
            </ScrollStaggerItem>
          ))}
        </ScrollStaggerList>
      </div>
    </section>
  );
}

function Integrations() {
  const integrations = [
    { name: 'GitHub', icon: Github, desc: 'PRs, issues, workflows' },
    { name: 'Vercel', icon: Triangle, desc: 'Deployments, billing' },
    { name: 'Supabase', icon: Database, desc: 'Tables, auth, storage' },
    { name: 'Slack', icon: MessageSquare, desc: 'Messages, DMs, files' },
    { name: 'Email', icon: Mail, desc: 'Transactional emails' },
  ];

  return (
    <section className="py-24 px-6 border-b border-edge">
      <div className="max-w-4xl mx-auto text-center">
        <ScrollFadeIn>
          <p className="text-sm text-accent font-medium uppercase tracking-wider mb-4">Integrations</p>
          <h2 className="text-3xl md:text-4xl font-bold text-content-primary tracking-tight mb-4">
            Connect your stack
          </h2>
          <p className="text-content-secondary mb-12">5 integrations at launch. More coming based on your feedback.</p>
        </ScrollFadeIn>
        <ScrollStaggerList className="flex flex-wrap justify-center gap-4">
          {integrations.map((i) => (
            <ScrollStaggerItem key={i.name}>
              <div className="flex items-center gap-3 rounded-xl border border-edge px-5 py-4 bg-surface-secondary/30 hover:border-accent/30 hover:bg-accent/[0.02] transition-all">
                <i.icon className="h-5 w-5 text-content-primary" />
                <div className="text-left">
                  <p className="text-sm font-medium text-content-primary">{i.name}</p>
                  <p className="text-2xs text-content-tertiary">{i.desc}</p>
                </div>
              </div>
            </ScrollStaggerItem>
          ))}
        </ScrollStaggerList>
      </div>
    </section>
  );
}

function ExampleRules() {
  const [active, setActive] = useState('cost');
  const activeRule = exampleRules.find((r) => r.id === active)!;

  return (
    <section className="py-24 px-6 bg-surface-secondary/30 border-b border-edge">
      <div className="max-w-4xl mx-auto">
        <ScrollFadeIn>
          <p className="text-sm text-accent font-medium uppercase tracking-wider mb-4">Examples</p>
          <h2 className="text-3xl md:text-4xl font-bold text-content-primary tracking-tight mb-12">
            Real rules, real use cases
          </h2>
        </ScrollFadeIn>
        <div className="flex gap-3 mb-6">
          {exampleRules.map((r) => (
            <button
              key={r.id}
              onClick={() => setActive(r.id)}
              className={cn(
                'rounded-lg px-4 py-2 text-sm transition-all',
                active === r.id
                  ? 'bg-accent/10 text-accent border border-accent/30'
                  : 'text-content-tertiary hover:text-content-secondary border border-transparent',
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
        <motion.div
          key={active}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25 }}
          className="rounded-xl border border-edge bg-surface-primary overflow-hidden"
        >
          <div className="flex items-center gap-1.5 px-4 py-2.5 border-b border-edge bg-surface-secondary/50">
            <div className="h-2.5 w-2.5 rounded-full bg-content-tertiary/30" />
            <div className="h-2.5 w-2.5 rounded-full bg-content-tertiary/30" />
            <div className="h-2.5 w-2.5 rounded-full bg-content-tertiary/30" />
            <span className="ml-2 text-2xs text-content-tertiary font-mono">{activeRule.id}.yaml</span>
          </div>
          <pre className="p-5 text-sm font-mono text-content-secondary leading-relaxed overflow-x-auto">
            {activeRule.yaml}
          </pre>
        </motion.div>
      </div>
    </section>
  );
}

function Pricing() {
  return (
    <section id="pricing" className="py-24 px-6 border-b border-edge">
      <div className="max-w-5xl mx-auto">
        <ScrollFadeIn className="text-center mb-16">
          <p className="text-sm text-accent font-medium uppercase tracking-wider mb-4">Pricing</p>
          <h2 className="text-3xl md:text-4xl font-bold text-content-primary tracking-tight mb-4">
            Start free, scale as you grow
          </h2>
          <p className="text-content-secondary">All plans include a 14-day free trial. No credit card required.</p>
        </ScrollFadeIn>
        <ScrollStaggerList className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {plans.map((plan) => (
            <ScrollStaggerItem key={plan.name}>
              <div className={cn(
                'relative rounded-xl border p-6 flex flex-col h-full transition-all',
                plan.highlighted
                  ? 'border-accent/40 bg-accent/[0.03] ring-1 ring-accent/20'
                  : 'border-edge bg-surface-secondary/30 hover:border-edge-secondary',
              )}>
                {plan.highlighted && (
                  <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-accent px-3 py-0.5 text-2xs font-semibold text-surface-primary">
                    Popular
                  </span>
                )}
                <h3 className="text-sm font-semibold text-content-primary">{plan.name}</h3>
                <div className="flex items-baseline gap-1 mt-2 mb-4">
                  <span className="text-3xl font-bold text-content-primary">{plan.price}</span>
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
                <Button variant={plan.highlighted ? 'primary' : 'secondary'} size="md" className="w-full">
                  {plan.cta}
                </Button>
              </div>
            </ScrollStaggerItem>
          ))}
        </ScrollStaggerList>
      </div>
    </section>
  );
}

function FAQ() {
  const [openId, setOpenId] = useState<number | null>(null);

  return (
    <section className="py-24 px-6 border-b border-edge">
      <div className="max-w-3xl mx-auto">
        <ScrollFadeIn className="text-center mb-16">
          <h2 className="text-3xl md:text-4xl font-bold text-content-primary tracking-tight">
            Frequently asked questions
          </h2>
        </ScrollFadeIn>
        <div className="space-y-2">
          {faqs.map((faq, i) => (
            <ScrollFadeIn key={i} delay={i * 0.05}>
              <button
                onClick={() => setOpenId(openId === i ? null : i)}
                className="w-full rounded-xl border border-edge p-5 text-left hover:bg-surface-secondary/30 transition-colors"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-content-primary">{faq.q}</span>
                  <ChevronDown className={cn(
                    'h-4 w-4 text-content-tertiary transition-transform duration-200 shrink-0 ml-4',
                    openId === i && 'rotate-180',
                  )} />
                </div>
                <motion.div
                  initial={false}
                  animate={{ height: openId === i ? 'auto' : 0, opacity: openId === i ? 1 : 0 }}
                  transition={{ duration: 0.2 }}
                  className="overflow-hidden"
                >
                  <p className="text-sm text-content-tertiary leading-relaxed mt-3">{faq.a}</p>
                </motion.div>
              </button>
            </ScrollFadeIn>
          ))}
        </div>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="py-16 px-6">
      <div className="max-w-4xl mx-auto flex flex-col md:flex-row items-center justify-between gap-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent">
            <Zap className="h-3.5 w-3.5 text-surface-primary" />
          </div>
          <span className="text-sm font-semibold">TinyOps</span>
        </div>
        <div className="flex items-center gap-6 text-xs text-content-tertiary">
          <Link href="/pricing" className="hover:text-content-secondary transition-colors">Pricing</Link>
          <Link href="#" className="hover:text-content-secondary transition-colors">Docs</Link>
          <Link href="#" className="hover:text-content-secondary transition-colors">GitHub</Link>
          <Link href="#" className="hover:text-content-secondary transition-colors">Twitter</Link>
        </div>
        <p className="text-2xs text-content-tertiary">&copy; 2026 TinyOps. All rights reserved.</p>
      </div>
    </footer>
  );
}

export default function HomePage() {
  return (
    <main className="min-h-screen bg-surface-primary">
      <nav className="fixed top-0 inset-x-0 z-50 glass border-b border-edge">
        <div className="max-w-5xl mx-auto flex items-center justify-between h-14 px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent">
              <Zap className="h-3.5 w-3.5 text-surface-primary" />
            </div>
            <span className="text-sm font-semibold">TinyOps</span>
          </div>
          <div className="hidden md:flex items-center gap-6 text-sm text-content-tertiary">
            <Link href="#how-it-works" className="hover:text-content-primary transition-colors">How It Works</Link>
            <Link href="#pricing" className="hover:text-content-primary transition-colors">Pricing</Link>
            <Link href="#" className="hover:text-content-primary transition-colors">Docs</Link>
          </div>
          <div className="flex items-center gap-3">
            <Link href="/login">
              <Button variant="ghost" size="sm">Log In</Button>
            </Link>
            <Link href="/signup">
              <Button size="sm">Get Started</Button>
            </Link>
          </div>
        </div>
      </nav>

      <Hero />
      <Problem />
      <HowItWorks />
      <Integrations />
      <ExampleRules />
      <Pricing />
      <FAQ />
      <Footer />
    </main>
  );
}
