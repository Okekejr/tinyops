'use client';

import { GSAPReveal } from '@/components/motion/gsap-animations';
import { Shield, Lock, Eye, Key } from 'lucide-react';

const badges = [
  { icon: Shield, title: 'AES-256-GCM', desc: 'Credentials encrypted at rest' },
  { icon: Lock, title: 'Tenant Isolation', desc: 'Every request scoped to your org' },
  { icon: Eye, title: 'Read-Only Access', desc: 'We never push code to your repos' },
  { icon: Key, title: 'JWT Sessions', desc: '24h expiry, no server-side state' },
];

function GeometricIllustration() {
  return (
    <div className="relative w-full aspect-square max-w-[280px] mx-auto">
      <div className="absolute inset-0 bg-cross-grid opacity-30 rounded-2xl" />

      <div className="absolute inset-[15%] rounded-full border border-edge/30" />
      <div className="absolute inset-[25%] rounded-full border border-accent/20" />
      <div className="absolute inset-[35%] rounded-full border border-accent/10 border-dashed" />

      <div className="absolute inset-0 flex items-center justify-center">
        <div className="h-16 w-16 rounded-2xl bg-accent/10 border border-accent/30 flex items-center justify-center glow-accent">
          <Shield className="h-7 w-7 text-accent" />
        </div>
      </div>

      <div className="absolute top-[12%] left-1/2 -translate-x-1/2 h-2 w-2 rounded-full bg-accent/40" />
      <div className="absolute bottom-[12%] left-1/2 -translate-x-1/2 h-2 w-2 rounded-full bg-accent/40" />
      <div className="absolute top-1/2 -translate-y-1/2 left-[12%] h-2 w-2 rounded-full bg-accent/40" />
      <div className="absolute top-1/2 -translate-y-1/2 right-[12%] h-2 w-2 rounded-full bg-accent/40" />
    </div>
  );
}

export function SecuritySection() {
  return (
    <section className="py-24 md:py-32 px-6 bg-surface-secondary/20 border-y border-edge/30">
      <div className="max-w-6xl mx-auto">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 lg:gap-16 items-center">
          <GSAPReveal from={{ opacity: 0, x: -30 }} to={{ opacity: 1, x: 0 }}>
            <p className="text-sm text-accent font-medium uppercase tracking-wider mb-4">Security</p>
            <h2 className="text-3xl md:text-4xl font-bold text-content-primary tracking-tight leading-[1.15] mb-6">
              Security-first<br />by design
            </h2>
            <p className="text-sm text-content-secondary leading-relaxed max-w-md">
              We designed TinyOps with data privacy and information security at the core. All credentials are encrypted, every request is tenant-isolated, and we never take write actions on your accounts unless you explicitly configure them.
            </p>
          </GSAPReveal>

          <GSAPReveal from={{ opacity: 0, x: 30 }} to={{ opacity: 1, x: 0 }} delay={0.2}>
            <div className="space-y-6">
              <GeometricIllustration />
              <div className="grid grid-cols-2 gap-3">
                {badges.map((badge) => (
                  <div
                    key={badge.title}
                    className="rounded-xl border border-edge bg-surface-primary/40 p-3 flex items-start gap-2.5"
                  >
                    <div className="h-7 w-7 rounded-lg bg-accent/10 flex items-center justify-center shrink-0">
                      <badge.icon className="h-3.5 w-3.5 text-accent" />
                    </div>
                    <div>
                      <p className="text-[10px] font-semibold text-content-primary">{badge.title}</p>
                      <p className="text-[9px] text-content-tertiary leading-snug">{badge.desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </GSAPReveal>
        </div>
      </div>
    </section>
  );
}
