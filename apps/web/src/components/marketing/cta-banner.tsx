'use client';

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { GSAPReveal } from '@/components/motion/gsap-animations';
import { TextGradient } from '@/components/motion/text-gradient';

export function CTABanner() {
  return (
    <section className="relative py-32 md:py-44 px-6 overflow-hidden">
      {/* Dramatic background */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_60%_40%_at_50%_50%,rgb(var(--emerald-1)/0.2),transparent_70%)]" />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_120%,rgb(var(--emerald-2)/0.15),transparent_50%)]" />
      <div
        className="absolute inset-0 opacity-[0.03] pointer-events-none"
        style={{
          backgroundImage: 'radial-gradient(circle, rgb(var(--emerald-4)) 1px, transparent 1px)',
          backgroundSize: '32px 32px',
        }}
      />

      <GSAPReveal className="relative max-w-4xl mx-auto text-center">
        <h2 className="text-4xl md:text-6xl lg:text-7xl font-bold text-content-primary tracking-tighter leading-[0.9] mb-6">
          Ready to ship
          <br />
          <TextGradient>without worry?</TextGradient>
        </h2>
        <p className="text-base md:text-lg text-content-secondary mb-10 max-w-lg mx-auto leading-relaxed">
          Set up your first automation in under 3 minutes.
          No credit card. No configuration headaches.
        </p>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
          <Link href="/signup">
            <Button size="lg" className="text-base px-8 h-12 shadow-xl shadow-accent/15">
              Get Started Free
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
          <a
            href="https://docs.tinyops.cc"
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm text-content-secondary hover:text-content-primary transition-colors group flex items-center gap-1.5"
          >
            Read the docs
            <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-0.5 transition-transform" />
          </a>
        </div>
      </GSAPReveal>
    </section>
  );
}
