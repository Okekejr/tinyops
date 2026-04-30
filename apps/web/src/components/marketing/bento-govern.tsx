'use client';

import { GSAPStagger } from '@/components/motion/gsap-animations';
import { PoliciesMockup } from './mockups/policies-mockup';
import { ApprovalsMockup } from './mockups/approvals-mockup';
import { AuditMockup } from './mockups/audit-mockup';

export function BentoGovern() {
  return (
    <section className="py-24 md:py-32 px-6">
      <div className="max-w-6xl mx-auto">
        <div className="mb-12 md:mb-16">
          <span className="section-number">§03</span>
          <p className="text-sm text-accent font-medium uppercase tracking-wider mt-1 mb-4">Govern</p>
          <h2 className="text-3xl md:text-5xl font-bold text-content-primary tracking-tight leading-[1.1]">
            Enforce standards without<br className="hidden md:block" /> being the bad guy
          </h2>
        </div>

        <GSAPStagger className="grid grid-cols-1 md:grid-cols-2 gap-4" stagger={0.15}>
          <div className="group rounded-2xl border border-edge bg-surface-secondary/20 p-6 transition-all hover:border-accent/20 hover:bg-surface-secondary/30">
            <div className="flex items-center gap-2 mb-1">
              <div className="h-2 w-2 rounded-full bg-blue-400" />
              <h3 className="text-sm font-semibold text-content-primary">Merge Policies</h3>
            </div>
            <p className="text-xs text-content-tertiary mb-4">
              Block or warn PRs that don&apos;t meet coverage, approval, or naming requirements. Shows as GitHub status checks.
            </p>
            <PoliciesMockup />
          </div>

          <div className="md:row-span-2 group rounded-2xl border border-edge bg-surface-secondary/20 p-6 transition-all hover:border-accent/20 hover:bg-surface-secondary/30">
            <div className="flex items-center gap-2 mb-1">
              <div className="h-2 w-2 rounded-full bg-purple-400" />
              <h3 className="text-sm font-semibold text-content-primary">Approval Workflows</h3>
            </div>
            <p className="text-xs text-content-tertiary mb-4">
              Require team approval for high-stakes actions like enabling production rules, deleting rules with history, or editing active policies. Keyboard-first.
            </p>
            <ApprovalsMockup />
          </div>

          <div className="group rounded-2xl border border-edge bg-surface-secondary/20 p-6 transition-all hover:border-accent/20 hover:bg-surface-secondary/30">
            <div className="flex items-center gap-2 mb-1">
              <div className="h-2 w-2 rounded-full bg-accent" />
              <h3 className="text-sm font-semibold text-content-primary">Audit Trail</h3>
            </div>
            <p className="text-xs text-content-tertiary mb-4">
              Immutable log of every action in your organization. Search, filter, and export for compliance.
            </p>
            <AuditMockup />
          </div>
        </GSAPStagger>
      </div>
    </section>
  );
}
