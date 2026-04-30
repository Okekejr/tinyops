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
    <section className="py-24 md:py-32 px-6 bg-surface-secondary/20 border-y border-edge/30">
      <div className="max-w-6xl mx-auto">
        <div className="mb-12 md:mb-16">
          <span className="section-number">§02</span>
          <p className="text-sm text-accent font-medium uppercase tracking-wider mt-1 mb-4">Automate</p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 lg:gap-16 items-start">
          <GSAPReveal from={{ opacity: 0, x: -30 }} to={{ opacity: 1, x: 0 }}>
            <h2 className="text-3xl md:text-4xl font-bold text-content-primary tracking-tight leading-[1.15] mb-6">
              Rules that run<br />themselves
            </h2>
            <p className="text-sm text-content-secondary leading-relaxed mb-8 max-w-md">
              Define trigger → condition → action rules in YAML or with the visual builder.
              TinyOps handles the scheduling, the API calls, the retries, and the notifications.
              You just describe what should happen.
            </p>

            <ul className="space-y-3">
              {features.map((f) => (
                <li key={f} className="flex items-center gap-2.5 text-sm text-content-secondary">
                  <div className="h-5 w-5 rounded-md bg-accent/10 flex items-center justify-center shrink-0">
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
