'use client';

import { GSAPStagger } from '@/components/motion/gsap-animations';
import { PrHealthMockup } from './mockups/pr-health-mockup';
import { CostGuardMockup } from './mockups/cost-guard-mockup';
import { DeploySafetyMockup } from './mockups/deploy-safety-mockup';

export function BentoProtect() {
  return (
    <section id="features" className="py-24 md:py-32 px-6">
      <div className="max-w-6xl mx-auto">
        <div className="mb-12 md:mb-16">
          <span className="section-number">§01</span>
          <p className="text-sm text-accent font-medium uppercase tracking-wider mt-1 mb-4">Protect</p>
          <h2 className="text-3xl md:text-5xl font-bold text-content-primary tracking-tight leading-[1.1]">
            Your code has a<br className="hidden md:block" /> bodyguard now
          </h2>
        </div>

        <GSAPStagger className="grid grid-cols-1 md:grid-cols-2 gap-4" stagger={0.15}>
          <div className="md:row-span-2 group rounded-2xl border border-edge bg-surface-secondary/20 p-6 transition-all hover:border-accent/20 hover:bg-surface-secondary/30">
            <div className="flex items-center gap-2 mb-1">
              <div className="h-2 w-2 rounded-full bg-accent" />
              <h3 className="text-sm font-semibold text-content-primary">PR Health</h3>
            </div>
            <p className="text-xs text-content-tertiary mb-4">
              Monitors pull requests for stale PRs, missing tests, oversized changes, slow reviews, and risky Friday merges.
            </p>
            <PrHealthMockup />
          </div>

          <div className="group rounded-2xl border border-edge bg-surface-secondary/20 p-6 transition-all hover:border-accent/20 hover:bg-surface-secondary/30">
            <div className="flex items-center gap-2 mb-1">
              <div className="h-2 w-2 rounded-full bg-accent" />
              <h3 className="text-sm font-semibold text-content-primary">Cost Guard</h3>
            </div>
            <p className="text-xs text-content-tertiary mb-4">
              Tracks Vercel billing and Supabase usage. Alerts before budgets surprise you.
            </p>
            <CostGuardMockup />
          </div>

          <div className="group rounded-2xl border border-edge bg-surface-secondary/20 p-6 transition-all hover:border-accent/20 hover:bg-surface-secondary/30">
            <div className="flex items-center gap-2 mb-1">
              <div className="h-2 w-2 rounded-full bg-accent" />
              <h3 className="text-sm font-semibold text-content-primary">Deploy Safety</h3>
            </div>
            <p className="text-xs text-content-tertiary mb-4">
              Flags risky deploys and sends Slack notifications for every production push.
            </p>
            <DeploySafetyMockup />
          </div>
        </GSAPStagger>
      </div>
    </section>
  );
}
