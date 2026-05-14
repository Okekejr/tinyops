'use client';

import { Check } from 'lucide-react';
import { GSAPReveal } from '@/components/motion/gsap-animations';
import { RuleTabs } from './rule-tabs';

const features = [
  'Visual builder or YAML, your choice',
  'Shadow mode to test before going live',
  'Schedule, webhook, or poll triggers',
  'Business hours & freeze window awareness',
  'Template library for common patterns',
  'Step-by-step execution debugging',
];

export function SectionAutomate() {
  return (
    <section className="py-28 md:py-36 px-6 relative overflow-hidden">
      {/* Subtle background gradient */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_70%_50%_at_30%_50%,rgb(var(--emerald-1)/0.06),transparent)] pointer-events-none" />

      <div className="relative max-w-6xl mx-auto">
        <GSAPReveal className="mb-14 md:mb-20">
          <p className="text-sm text-accent font-medium mb-4">Detect</p>
          <h2 className="text-3xl md:text-5xl lg:text-6xl font-bold text-content-primary tracking-tighter leading-[0.95] max-w-2xl">
            Rules that think, then act.
          </h2>
        </GSAPReveal>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 lg:gap-20 items-start">
          <GSAPReveal from={{ opacity: 0, x: -30 }} to={{ opacity: 1, x: 0 }}>
            <p className="text-base text-content-secondary leading-relaxed mb-8 max-w-md">
              AI-powered rule suggestions detect patterns in your stack and recommend enforcement policies. For example: &ldquo;You have 3 repos without deploy protection. Add a Friday freeze?&rdquo; Define rules in YAML or the visual builder. TinyOps handles scheduling, API calls, retries, and notifications.
            </p>

            <ul className="space-y-3.5">
              {features.map((f) => (
                <li key={f} className="flex items-center gap-3 text-sm text-content-secondary">
                  <div className="h-5 w-5 rounded-md bg-accent/10 border border-accent/20 flex items-center justify-center shrink-0">
                    <Check className="h-3 w-3 text-accent" />
                  </div>
                  {f}
                </li>
              ))}
            </ul>
          </GSAPReveal>

          <GSAPReveal from={{ opacity: 0, x: 30 }} to={{ opacity: 1, x: 0 }} delay={0.2}>
            <RuleTabs />
          </GSAPReveal>
        </div>
      </div>
    </section>
  );
}
