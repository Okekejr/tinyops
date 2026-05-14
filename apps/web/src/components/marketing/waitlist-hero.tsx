'use client';

import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { Github, FileCode2, Shield, DollarSign, Rocket } from 'lucide-react';
import { WaitlistForm } from './waitlist-form';

export function WaitlistHero() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    if (mq.matches || !containerRef.current) return;

    const ctx = gsap.context(() => {
      const tl = gsap.timeline({ defaults: { ease: 'power3.out' } });
      tl.from('[data-animate="pill"]', { opacity: 0, y: -10, duration: 0.5 })
        .from('[data-animate="headline"]', { opacity: 0, y: 30, duration: 0.8 }, '-=0.2')
        .from('[data-animate="subline"]', { opacity: 0, y: 20, duration: 0.6 }, '-=0.4')
        .from('[data-animate="card"]', { opacity: 0, y: 40, scale: 0.97, duration: 0.8 }, '-=0.3')
        .from('[data-animate="features"]', { opacity: 0, y: 15, duration: 0.5 }, '-=0.2')
        .from('[data-animate="social-proof"]', { opacity: 0, duration: 0.5 }, '-=0.2')
        .from('[data-animate="trust"]', { opacity: 0, y: 10, duration: 0.4 }, '-=0.2');
    }, containerRef);

    return () => ctx.revert();
  }, []);

  return (
    <section
      ref={containerRef}
      id="main-content"
      className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-4 py-24 md:py-32"
    >
      <div className="bg-perspective-grid absolute inset-0 opacity-40" aria-hidden="true" />
      <div className="bg-glow-hero absolute inset-0" aria-hidden="true" />
      <div className="glow-breathe absolute inset-0 rounded-full bg-accent/5 blur-[120px] mx-auto w-[600px] h-[600px] top-1/4" aria-hidden="true" />
      <div className="bg-dot-grid absolute inset-0 opacity-[0.03]" aria-hidden="true" />

      <div className="relative z-10 flex flex-col items-center text-center max-w-2xl mx-auto">
        <span data-animate="pill" className="inline-flex items-center gap-2 rounded-full border border-edge/30 bg-surface-secondary/20 backdrop-blur-sm px-4 py-1.5 text-xs text-content-secondary mb-8">
          <span className="flex h-1.5 w-1.5 rounded-full bg-accent animate-pulse" aria-hidden="true" />
          Building in public
        </span>

        <h1 data-animate="headline" className="text-4xl md:text-5xl lg:text-6xl font-bold tracking-tight text-content-primary leading-[1.1] mb-4">
          The enforcement layer{' '}
          <br className="hidden sm:block" />
          for your dev stack.
        </h1>

        <p data-animate="subline" className="text-lg md:text-xl text-content-tertiary mb-10 max-w-md">
          Define rules. Connect GitHub. Ship without worry.
        </p>

        <WaitlistForm reducedMotion={reducedMotion} />

        <div data-animate="features" className="mt-8 grid grid-cols-3 gap-4 max-w-sm w-full">
          <div className="flex flex-col items-center gap-1.5 text-center">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-accent/10 border border-accent/20">
              <Shield className="h-4 w-4 text-accent" />
            </div>
            <span className="text-2xs text-content-tertiary">PR Health</span>
            <span className="text-2xs text-content-tertiary/60">Automated review checks</span>
          </div>
          <div className="flex flex-col items-center gap-1.5 text-center">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-accent/10 border border-accent/20">
              <DollarSign className="h-4 w-4 text-accent" />
            </div>
            <span className="text-2xs text-content-tertiary">Cost Guards</span>
            <span className="text-2xs text-content-tertiary/60">Budget breach alerts</span>
          </div>
          <div className="flex flex-col items-center gap-1.5 text-center">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-accent/10 border border-accent/20">
              <Rocket className="h-4 w-4 text-accent" />
            </div>
            <span className="text-2xs text-content-tertiary">Deploy Safety</span>
            <span className="text-2xs text-content-tertiary/60">Rollback protections</span>
          </div>
        </div>

        <div data-animate="trust" className="flex items-center gap-6 mt-6 text-xs text-content-tertiary">
          <span className="flex items-center gap-1.5">
            <Github className="h-3.5 w-3.5" aria-hidden="true" />
            GitHub-connected
          </span>
          <span className="flex items-center gap-1.5">
            <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
            YAML-first config
          </span>
        </div>

        <p className="mt-6 text-xs text-content-tertiary flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
          <span>Built by{' '}
            <a href="https://github.com/Okekejr" className="text-content-secondary hover:text-content-primary transition-colors underline underline-offset-2 py-2 -my-2 inline-block">
              Emmanuel
            </a>
          </span>
          <a href="/changelog" className="text-content-secondary hover:text-content-primary transition-colors underline underline-offset-2 py-2 -my-2 inline-block">
            See what we&apos;re building
          </a>
          <a href="https://x.com/dylanokeks" className="text-content-secondary hover:text-content-primary transition-colors underline underline-offset-2 py-2 -my-2 inline-block">
            Follow on X
          </a>
        </p>

        <p className="mt-3 text-2xs text-content-tertiary">
          Questions?{' '}
          <a href="mailto:hello@tinyops.cc" className="underline underline-offset-2 hover:text-content-secondary transition-colors">
            hello@tinyops.cc
          </a>
        </p>
      </div>
    </section>
  );
}
