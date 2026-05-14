'use client';

import { GSAPReveal } from '@/components/motion/gsap-animations';
import { InfiniteMarquee } from '@/components/motion/infinite-marquee';
import { cn } from '@/lib/utils';
import {
  Github,
  Triangle,
  Database,
  MessageSquare,
  Mail,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

interface ActiveIntegration {
  name: string;
  Icon: LucideIcon;
  description: string;
}

const activeIntegrations: ActiveIntegration[] = [
  { name: 'GitHub', Icon: Github, description: 'Monitor PRs, reviews, and merge policies' },
  { name: 'Vercel', Icon: Triangle, description: 'Track billing, deployments, and usage' },
  { name: 'Supabase', Icon: Database, description: 'Watch database metrics and auth events' },
  { name: 'Slack', Icon: MessageSquare, description: 'Deliver alerts to any channel' },
  { name: 'Email', Icon: Mail, description: 'Send reports and digests' },
];

const comingSoon = [
  'PagerDuty',
  'Linear',
  'Datadog',
  'Jira',
  'Discord',
  'Terraform',
  'Opsgenie',
  'Railway',
  'Neon',
  'Render',
  'Resend',
  'Planetscale',
  'VS Code',
];

export function IntegrationGrid() {
  return (
    <section className="py-24 md:py-32 px-6">
      <div className="max-w-6xl mx-auto">
        {/* Header */}
        <GSAPReveal className="text-center mb-16">
          <p className="text-sm text-accent font-medium uppercase tracking-wider mb-4">
            Integrations
          </p>
          <h2 className="text-3xl md:text-5xl font-bold text-content-primary tracking-tight mb-4">
            Works with your entire stack
          </h2>
          <p className="text-sm text-content-secondary max-w-lg mx-auto">
            5 integrations at launch. Connect your tools and let TinyOps orchestrate across them.
          </p>
        </GSAPReveal>

        {/* Active integrations with radial glow */}
        <GSAPReveal delay={0.15}>
          <div className="relative">
            {/* Radial gradient glow behind cards */}
            <div className="absolute inset-0 -top-12 -bottom-12 pointer-events-none">
              <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgb(var(--emerald-3)/0.08)_0%,transparent_70%)]" />
            </div>

            {/* Active integration cards */}
            <div className="relative grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
              {activeIntegrations.map((integration) => (
                <div
                  key={integration.name}
                  className={cn(
                    'group flex flex-col items-center text-center rounded-2xl border border-edge/60 p-6',
                    'bg-surface-secondary/40 backdrop-blur-sm',
                    'transition-all duration-300',
                    'hover:border-accent/30 hover:shadow-[0_0_24px_-4px_rgb(var(--emerald-3)/0.15)]',
                    'hover:bg-surface-secondary/70'
                  )}
                >
                  <div className="flex items-center justify-center w-14 h-14 rounded-xl bg-accent/[0.06] border border-accent/10 mb-4 transition-colors group-hover:bg-accent/[0.1] group-hover:border-accent/20">
                    <integration.Icon className="h-8 w-8 text-content-primary" />
                  </div>
                  <h3 className="text-sm font-semibold text-content-primary mb-1">
                    {integration.name}
                  </h3>
                  <p className="text-xs text-content-tertiary leading-relaxed">
                    {integration.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </GSAPReveal>

        {/* Coming soon marquee */}
        <GSAPReveal delay={0.3} className="mt-14">
          <p className="text-xs text-content-tertiary text-center uppercase tracking-wider mb-5">
            Coming soon
          </p>
          <InfiniteMarquee speed={40} className="py-2" aria-label="Upcoming integrations">
            {comingSoon.map((name) => (
              <span
                key={name}
                className={cn(
                  'inline-flex items-center mx-3 px-4 py-2 rounded-full',
                  'text-xs font-medium text-content-tertiary',
                  'border border-edge/40 bg-surface-secondary/30'
                )}
              >
                {name}
              </span>
            ))}
          </InfiniteMarquee>
        </GSAPReveal>
      </div>
    </section>
  );
}
