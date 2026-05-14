'use client';

import { GSAPReveal } from '@/components/motion/gsap-animations';
import { LegalHeading } from './legal-heading';

interface LegalSectionProps {
  id: string;
  number?: string;
  title: string;
  children: React.ReactNode;
}

export function LegalSection({ id, number, title, children }: LegalSectionProps) {
  return (
    <GSAPReveal
      from={{ opacity: 0, y: 24 }}
      duration={0.6}
      scrollStart="top 85%"
      once
    >
      <section
        id={id}
        className="legal-section py-8 border-b border-line-subtle last:border-b-0"
        style={{ scrollMarginTop: '7rem' }}
      >
        <LegalHeading id={`${id}-heading`} number={number} level={2}>
          {title}
        </LegalHeading>
        <div className="mt-4 space-y-4 text-body text-text-secondary leading-relaxed [&_a]:text-accent [&_a]:underline [&_a]:decoration-accent/40 [&_a:hover]:decoration-accent [&_a]:underline-offset-2 [&_a]:transition-colors [&_a]:duration-[var(--duration-micro)]">
          {children}
        </div>
      </section>
    </GSAPReveal>
  );
}
