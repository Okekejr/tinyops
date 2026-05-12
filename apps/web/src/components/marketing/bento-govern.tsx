'use client';

import { GSAPReveal, GSAPStagger } from '@/components/motion/gsap-animations';
import { PoliciesMockup } from './mockups/policies-mockup';
import { ApprovalsMockup } from './mockups/approvals-mockup';
import { AuditMockup } from './mockups/audit-mockup';

export function BentoGovern() {
  return (
    <section className="py-28 md:py-36 px-6">
      <div className="max-w-6xl mx-auto">
        <GSAPReveal className="mb-14 md:mb-20">
          <p className="text-sm text-accent font-medium mb-4">Govern</p>
          <h2 className="text-3xl md:text-5xl lg:text-6xl font-bold text-content-primary tracking-tighter leading-[0.95]">
            Enforce standards without
            <br />
            being the bad guy.
          </h2>
        </GSAPReveal>

        <GSAPStagger className="grid grid-cols-1 md:grid-cols-2 gap-4" stagger={0.12}>
          {/* Merge Policies */}
          <div className="group relative rounded-2xl border border-edge/30 bg-surface-primary/60 p-6 transition-all duration-300 hover:border-blue-400/20 overflow-hidden">
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgb(96_165_250/0.06),transparent_60%)] pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
            <div className="relative">
              <div className="flex items-center gap-2 mb-1">
                <div className="h-2 w-2 rounded-full bg-blue-400" />
                <h3 className="text-base font-semibold text-content-primary">Merge Policies</h3>
              </div>
              <p className="text-xs text-content-tertiary mb-4">
                Block or warn PRs that don&apos;t meet coverage, approval, or naming requirements.
              </p>
              <PoliciesMockup />
            </div>
          </div>

          {/* Approval Workflows - tall card */}
          <div className="md:row-span-2 group relative rounded-2xl border border-edge/30 bg-surface-primary/60 p-6 md:p-8 transition-all duration-300 hover:border-purple-400/20 overflow-hidden">
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_bottom_right,rgb(192_132_252/0.06),transparent_60%)] pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
            <div className="relative">
              <div className="flex items-center gap-2 mb-1">
                <div className="h-2 w-2 rounded-full bg-purple-400" />
                <h3 className="text-lg font-semibold text-content-primary">Approval Workflows</h3>
              </div>
              <p className="text-sm text-content-tertiary mb-5 max-w-xs">
                Require team approval for high-stakes actions like enabling production rules or editing active policies.
              </p>
              <ApprovalsMockup />
            </div>
          </div>

          {/* Audit Trail */}
          <div className="group relative rounded-2xl border border-edge/30 bg-surface-primary/60 p-6 transition-all duration-300 hover:border-accent/20 overflow-hidden">
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_bottom_left,rgb(var(--emerald-1)/0.08),transparent_60%)] pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
            <div className="relative">
              <div className="flex items-center gap-2 mb-1">
                <div className="h-2 w-2 rounded-full bg-accent" />
                <h3 className="text-base font-semibold text-content-primary">Audit Trail</h3>
              </div>
              <p className="text-xs text-content-tertiary mb-4">
                Immutable log of every action. Search, filter, and export for compliance.
              </p>
              <AuditMockup />
            </div>
          </div>
        </GSAPStagger>
      </div>
    </section>
  );
}
