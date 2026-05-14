'use client';

import { useRef, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Github, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { GSAPReveal, GSAPStagger } from '@/components/motion/gsap-animations';

type StepVisualType = 'github-oauth' | 'rule-builder' | 'dashboard-result';

const STEPS: {
  number: string;
  title: string;
  description: string;
  visual: StepVisualType;
}[] = [
  {
    number: '01',
    title: 'Connect',
    description:
      'Link your GitHub org in one click. Read-only access, start with a single repo. Takes under 30 seconds.',
    visual: 'github-oauth',
  },
  {
    number: '02',
    title: 'Configure',
    description:
      'Write rules in YAML or use the visual builder. Start from templates. Your first rule takes 2 minutes.',
    visual: 'rule-builder',
  },
  {
    number: '03',
    title: 'Protected',
    description:
      'TinyOps enforces on every push. Risky PRs get blocked, cost spikes trigger alerts, everything is logged.',
    visual: 'dashboard-result',
  },
];

function usePrefersReducedMotion() {
  const [prefersReduced, setPrefersReduced] = useState(false);
  useEffect(() => {
    setPrefersReduced(
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }, []);
  return prefersReduced;
}

export function HowItWorks() {
  const reducedMotion = usePrefersReducedMotion();

  return (
    <section
      id="how-it-works"
      aria-labelledby="how-it-works-heading"
      className="scroll-mt-24 py-28 md:py-36 px-6"
    >
      <div className="max-w-6xl mx-auto">
        {/* Section header */}
        <GSAPReveal className="text-center mb-16 md:mb-20">
          <p className="text-sm text-accent font-medium mb-4">How It Works</p>
          <h2
            id="how-it-works-heading"
            className="text-3xl md:text-5xl lg:text-6xl font-bold text-content-primary tracking-tighter leading-[0.95] mb-4"
          >
            From zero to protected
            <br />
            in under 3 minutes.
          </h2>
          <p className="text-base md:text-lg text-content-secondary max-w-lg mx-auto">
            No agents to install. No CI changes. Connect, configure, done.
          </p>
        </GSAPReveal>

        {/* Steps grid with connectors */}
        <div className="relative">
          {/* Mobile vertical timeline connector */}
          <div className="md:hidden absolute left-6 top-6 bottom-6 w-px bg-gradient-to-b from-accent/40 via-accent/20 to-transparent" />

          {/* Desktop overlaid connector (positioned at vertical center of cards) */}
          <div className="hidden md:block absolute inset-x-0 top-1/2 -translate-y-1/2 z-0 pointer-events-none px-12">
            <StepConnector animated={!reducedMotion} />
          </div>

          <GSAPStagger
            className="relative z-10 grid grid-cols-1 md:grid-cols-3 gap-6 md:gap-5"
            stagger={0.15}
          >
            {/* Step 1: Connect */}
            <div
              className="group relative rounded-2xl border border-edge/30 bg-surface-primary/60 p-6 md:p-8 transition-all duration-300 hover:border-accent/20 overflow-hidden"
            >
              <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgb(var(--emerald-1)/0.08),transparent_60%)] pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
              <StepContent step={STEPS[0]} />
            </div>

            {/* Step 2: Configure */}
            <div
              className="group relative rounded-2xl border border-edge/30 bg-surface-primary/60 p-6 md:p-8 transition-all duration-300 hover:border-accent/20 overflow-hidden"
            >
              <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgb(var(--emerald-1)/0.08),transparent_60%)] pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
              <StepContent step={STEPS[1]} />
            </div>

            {/* Step 3: Protected (elevated outcome card) */}
            <div
              className="group relative rounded-2xl border border-edge/30 bg-surface-primary/60 p-6 md:p-8 transition-all duration-300 hover:border-accent/20 overflow-hidden md:ring-1 md:ring-accent/10 md:shadow-lg md:shadow-accent/5"
            >
              <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgb(var(--emerald-1)/0.08),transparent_60%)] pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
              <StepContent step={STEPS[2]} />
            </div>
          </GSAPStagger>
        </div>

        {/* CTA */}
        <GSAPReveal className="text-center mt-12 md:mt-14">
          <Link href="/signup?from=how-it-works">
            <Button
              size="lg"
              className="text-base px-8 h-12 shadow-xl shadow-accent/15"
            >
              Get started free
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
          <p className="text-sm text-content-secondary mt-3">
            Free plan. No credit card required.
          </p>
        </GSAPReveal>
      </div>
    </section>
  );
}

function StepContent({ step }: { step: (typeof STEPS)[number] }) {
  return (
    <div className="relative">
      <span className="text-5xl font-bold bg-gradient-to-b from-accent/25 to-accent/5 bg-clip-text text-transparent select-none leading-none">
        {step.number}
      </span>
      <h3 className="text-lg font-semibold text-content-primary mt-3 mb-2">
        {step.title}
      </h3>
      <p className="text-sm text-content-tertiary leading-relaxed mb-5">
        {step.description}
      </p>
      <div aria-hidden="true">
        <StepVisual type={step.visual} />
      </div>
    </div>
  );
}

function StepConnector({ animated }: { animated: boolean }) {
  return (
    <div className="relative w-full h-8">
      <svg
        viewBox="0 0 600 32"
        fill="none"
        className="w-full h-full"
        preserveAspectRatio="xMidYMid meet"
      >
        <path
          d="M 0 16 L 600 16"
          stroke="rgb(var(--emerald-1))"
          strokeOpacity="0.15"
          strokeWidth="1"
          strokeDasharray="4 4"
        />
        {animated && (
          <>
            <circle r="3" fill="rgb(var(--emerald-1))" opacity="0.6">
              <animateMotion
                dur="3s"
                repeatCount="indefinite"
                path="M 0 16 L 600 16"
              />
            </circle>
            <circle r="2" fill="rgb(var(--emerald-1))" opacity="0.3">
              <animateMotion
                dur="3s"
                repeatCount="indefinite"
                begin="1s"
                path="M 0 16 L 600 16"
              />
            </circle>
          </>
        )}
        <circle cx="100" cy="16" r="4" fill="rgb(var(--emerald-1))" opacity="0.4" />
        <circle cx="300" cy="16" r="4" fill="rgb(var(--emerald-1))" opacity="0.4" />
        <circle cx="500" cy="16" r="4" fill="rgb(var(--emerald-1))" opacity="0.4" />
      </svg>
    </div>
  );
}

function StepVisual({ type }: { type: StepVisualType }) {
  switch (type) {
    case 'github-oauth':
      return <GithubOAuthVisual />;
    case 'rule-builder':
      return <RuleBuilderVisual />;
    case 'dashboard-result':
      return <DashboardResultVisual />;
  }
}

function GithubOAuthVisual() {
  return (
    <div className="rounded-xl border border-edge/20 bg-surface-secondary/40 p-4 space-y-3">
      <div className="flex items-center gap-3">
        <div className="h-9 w-9 rounded-lg bg-white/5 border border-edge/30 flex items-center justify-center">
          <Github className="h-4 w-4 text-content-secondary" />
        </div>
        <div className="flex-1">
          <p className="text-xs font-medium text-content-primary">
            Connect to GitHub
          </p>
          <p className="text-[10px] text-content-tertiary">
            Read-only access to selected repos
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <div className="h-7 flex-1 rounded-md bg-accent/10 border border-accent/20 flex items-center justify-center group-hover:animate-pulse">
          <span className="text-[10px] font-medium text-accent">
            Authorize TinyOps
          </span>
        </div>
      </div>
      <div className="flex items-center gap-1.5 text-[10px] text-content-tertiary">
        <ShieldCheck className="h-3 w-3 text-accent/60" />
        <span>No write access. Revoke anytime.</span>
      </div>
    </div>
  );
}

function RuleBuilderVisual() {
  return (
    <div className="rounded-xl border border-edge/20 bg-surface-secondary/40 overflow-hidden">
      {/* Tab toggle (non-interactive mockup) */}
      <div className="flex items-center border-b border-edge/10 pointer-events-none cursor-default select-none">
        <div className="px-3 py-1.5 text-[9px] font-medium text-accent border-b border-accent bg-accent/5">
          Visual
        </div>
        <div className="px-3 py-1.5 text-[9px] text-content-tertiary">
          YAML
        </div>
        <span className="ml-auto mr-3 text-[9px] text-content-tertiary/60 font-mono">
          require-two-approvals
        </span>
      </div>
      {/* Visual builder representation */}
      <div className="p-3 space-y-2">
        <div className="flex items-center gap-2">
          <div className="h-5 w-14 rounded bg-accent/10 border border-accent/20 flex items-center justify-center">
            <span className="text-[8px] font-medium text-accent">WHEN</span>
          </div>
          <span className="text-[9px] text-content-tertiary">
            Pull request opened
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div className="h-5 w-14 rounded bg-warning/10 border border-warning/20 flex items-center justify-center">
            <span className="text-[8px] font-medium text-warning">IF</span>
          </div>
          <span className="text-[9px] text-content-tertiary">
            Approvals &lt; 2
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div className="h-5 w-14 rounded bg-blue-500/10 border border-blue-500/20 flex items-center justify-center">
            <span className="text-[8px] font-medium text-blue-400">THEN</span>
          </div>
          <span className="text-[9px] text-content-tertiary">
            Block merge + request review
          </span>
        </div>
      </div>
    </div>
  );
}

function DashboardResultVisual() {
  const ref = useRef<HTMLDivElement>(null);
  const hasAnimated = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || hasAnimated.current) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.classList.add('is-visible');
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !hasAnimated.current) {
          hasAnimated.current = true;
          el.classList.add('is-visible');
          observer.disconnect();
        }
      },
      { threshold: 0.3 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={ref} className="how-it-works-notifications rounded-xl border border-edge/20 bg-surface-secondary/40 p-3 space-y-2.5">
      <div className="notification-row flex items-start gap-2.5 rounded-lg bg-danger/5 border border-danger/10 p-2.5">
        <div className="h-5 w-5 rounded-full bg-danger/10 flex items-center justify-center flex-shrink-0 mt-0.5">
          <span className="text-[8px] text-danger">&times;</span>
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-[10px] font-medium text-content-primary truncate">
            PR #312 blocked
          </p>
          <p className="text-[9px] text-content-tertiary">
            Violated: require-two-approvals
          </p>
        </div>
        <span className="text-[9px] text-content-tertiary whitespace-nowrap">
          2m ago
        </span>
      </div>
      <div className="notification-row flex items-start gap-2.5 rounded-lg bg-warning/5 border border-warning/10 p-2.5">
        <div className="h-5 w-5 rounded-full bg-warning/10 flex items-center justify-center flex-shrink-0 mt-0.5">
          <span className="text-[8px] text-warning">!</span>
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-[10px] font-medium text-content-primary truncate">
            Cost spike detected
          </p>
          <p className="text-[9px] text-content-tertiary">
            Vercel: $48 &rarr; $72 this week
          </p>
        </div>
        <span className="text-[9px] text-content-tertiary whitespace-nowrap">
          1h ago
        </span>
      </div>
      <div className="notification-row flex items-start gap-2.5 rounded-lg bg-accent/5 border border-accent/10 p-2.5">
        <div className="h-5 w-5 rounded-full bg-accent/10 flex items-center justify-center flex-shrink-0 mt-0.5">
          <span className="text-[8px] text-accent">{'✓'}</span>
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-[10px] font-medium text-content-primary truncate">
            12 PRs checked today
          </p>
          <p className="text-[9px] text-content-tertiary">
            All policies passing
          </p>
        </div>
        <span className="text-[9px] text-content-tertiary whitespace-nowrap">
          now
        </span>
      </div>
    </div>
  );
}
