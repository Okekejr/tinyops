'use client';

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { GSAPReveal } from '@/components/motion/gsap-animations';

export function CTABanner() {
  return (
    <section className="py-24 md:py-32 px-6 relative overflow-hidden">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgb(var(--emerald-1)/0.12),transparent_70%)]" />
      <div className="absolute inset-0 bg-dot-grid opacity-[0.04]" />

      <GSAPReveal className="relative max-w-3xl mx-auto text-center">
        <h2 className="text-3xl md:text-5xl font-bold text-content-primary tracking-tight mb-4">
          Ready to protect your dev stack?
        </h2>
        <p className="text-sm md:text-base text-content-secondary mb-8 max-w-lg mx-auto">
          Set up your first automation in 3 minutes. No credit card required.
        </p>
        <div className="flex items-center justify-center gap-6">
          <Link href="/signup">
            <Button size="lg" className="text-base px-8 h-12 shadow-lg shadow-accent/10">
              Get Started Free
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
          <a
            href="https://docs.tinyops.cc"
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm text-content-secondary hover:text-content-primary transition-colors"
          >
            View Documentation
          </a>
        </div>
      </GSAPReveal>
    </section>
  );
}
