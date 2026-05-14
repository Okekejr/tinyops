'use client';

import { GSAPReveal, GSAPStagger } from '@/components/motion/gsap-animations';
import { PrHealthMockup } from './mockups/pr-health-mockup';
import { CostGuardMockup } from './mockups/cost-guard-mockup';
import { DeploySafetyMockup } from './mockups/deploy-safety-mockup';

export function BentoProtect() {
  return (
    <section className="py-28 md:py-36 px-6">
      <div className="max-w-6xl mx-auto">
        <GSAPReveal className="mb-14 md:mb-20">
          <p className="text-sm text-accent font-medium mb-4">Protect</p>
          <h2 className="text-3xl md:text-5xl lg:text-6xl font-bold text-content-primary tracking-tighter leading-[0.95]">
            Your code has a
            <br />
            bodyguard now.
          </h2>
        </GSAPReveal>

        <GSAPStagger className="grid grid-cols-1 md:grid-cols-2 gap-4" stagger={0.12}>
          {/* PR Health - tall card */}
          <div className="md:row-span-2 group relative rounded-2xl border border-edge/30 bg-surface-primary/60 p-6 md:p-8 transition-all duration-300 hover:border-accent/20 overflow-hidden">
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgb(var(--emerald-1)/0.08),transparent_60%)] pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
            <div className="relative">
              <h3 className="text-lg font-semibold text-content-primary mb-1">PR Health</h3>
              <p className="text-sm text-content-tertiary mb-5 max-w-xs">
                Monitors pull requests for stale PRs, missing tests, oversized changes, and risky Friday merges.
              </p>
              <PrHealthMockup />
            </div>
          </div>

          {/* Cost Guard */}
          <div className="group relative rounded-2xl border border-edge/30 bg-surface-primary/60 p-6 transition-all duration-300 hover:border-accent/20 overflow-hidden">
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_bottom_left,rgb(var(--emerald-1)/0.08),transparent_60%)] pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
            <div className="relative">
              <h3 className="text-base font-semibold text-content-primary mb-1">Cost Guard</h3>
              <p className="text-xs text-content-tertiary mb-4">
                Tracks Vercel billing and Supabase usage. Alerts before budgets surprise you.
              </p>
              <CostGuardMockup />
            </div>
          </div>

          {/* Deploy Safety */}
          <div className="group relative rounded-2xl border border-edge/30 bg-surface-primary/60 p-6 transition-all duration-300 hover:border-accent/20 overflow-hidden">
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgb(var(--emerald-1)/0.08),transparent_60%)] pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
            <div className="relative">
              <h3 className="text-base font-semibold text-content-primary mb-1">Deploy Safety</h3>
              <p className="text-xs text-content-tertiary mb-4">
                Flags risky deploys and sends Slack notifications for every production push.
              </p>
              <DeploySafetyMockup />
            </div>
          </div>
        </GSAPStagger>
      </div>
    </section>
  );
}
