'use client';

import { GSAPReveal } from '@/components/motion/gsap-animations';

export function DemoVideo() {
  return (
    <section className="relative py-24 md:py-32 px-6 overflow-hidden">
      <GSAPReveal className="relative max-w-5xl mx-auto">
        <div className="text-center mb-10 md:mb-14">
          <h2 className="text-3xl md:text-5xl font-bold text-content-primary tracking-tighter leading-[1.05] mb-4">
            See it in action
          </h2>
          <p className="text-base md:text-lg text-content-secondary max-w-xl mx-auto leading-relaxed">
            85 seconds. Declare guardrails as code, or have Claude create them for you over MCP.
          </p>
        </div>

        <div className="relative aspect-video w-full max-w-4xl mx-auto rounded-xl overflow-hidden shadow-2xl shadow-black/20 ring-1 ring-border-primary">
          <iframe
            src="https://www.youtube.com/embed/mYMKvlsPxUM?rel=0"
            title="TinyOps demo: declare guardrails as code, create rules via MCP"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            className="absolute inset-0 w-full h-full"
          />
        </div>
      </GSAPReveal>
    </section>
  );
}
