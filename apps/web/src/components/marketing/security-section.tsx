'use client';

import { GSAPReveal } from '@/components/motion/gsap-animations';
import { Shield, Lock, Eye, Key } from 'lucide-react';
import { cn } from '@/lib/utils';

const nodes = [
  { icon: Shield, label: 'AES-256', position: 'top' },
  { icon: Lock, label: 'Tenant Isolation', position: 'right' },
  { icon: Eye, label: 'Read-Only', position: 'bottom' },
  { icon: Key, label: 'JWT Sessions', position: 'left' },
] as const;

const stats = [
  { value: '256-bit', label: 'encryption' },
  { value: '0', label: 'repos stored' },
  { value: '24h', label: 'token expiry' },
  { value: 'SOC 2', label: 'ready' },
];

export function SecuritySection() {
  return (
    <section className="py-28 md:py-36 px-6">
      <div className="max-w-5xl mx-auto">
        {/* Header */}
        <GSAPReveal from={{ opacity: 0, y: 40 }} to={{ opacity: 1, y: 0 }}>
          <div className="text-center mb-16 md:mb-20">
            <p className="text-sm text-accent font-medium uppercase tracking-wider mb-4">
              Security
            </p>
            <h2 className="text-4xl md:text-6xl lg:text-7xl font-bold text-content-primary tracking-tight leading-[1.05] mb-6">
              No compromises.
            </h2>
            <p className="text-base md:text-lg text-content-secondary leading-relaxed max-w-2xl mx-auto">
              Every layer of TinyOps is designed with security at the core.
              Your credentials stay encrypted, your repos stay untouched,
              and your data never leaves your tenant boundary.
            </p>
          </div>
        </GSAPReveal>

        {/* Security Visualization Card */}
        <GSAPReveal
          from={{ opacity: 0, y: 60 }}
          to={{ opacity: 1, y: 0 }}
          delay={0.15}
        >
          <div className={cn(
            'rounded-3xl bg-surface-secondary/30 border border-edge/30',
            'p-8 md:p-12 lg:p-16 relative overflow-hidden'
          )}>
            {/* Radial glow background */}
            <div
              className="absolute inset-0 pointer-events-none"
              style={{
                background:
                  'radial-gradient(ellipse 50% 50% at 50% 50%, rgba(16, 185, 129, 0.08) 0%, transparent 70%)',
              }}
            />

            {/* Architecture Visualization */}
            <div className="relative flex items-center justify-center py-12 md:py-20">
              {/* Orbit rings */}
              <div className="absolute w-[240px] h-[240px] md:w-[340px] md:h-[340px] rounded-full border border-edge/20" />
              <div className="absolute w-[320px] h-[320px] md:w-[440px] md:h-[440px] rounded-full border border-edge/10 border-dashed" />

              {/* Dashed connector lines (SVG) */}
              <svg
                className="absolute w-[320px] h-[320px] md:w-[440px] md:h-[440px] text-accent/20"
                viewBox="0 0 440 440"
                fill="none"
              >
                {/* Top to center */}
                <line
                  x1="220"
                  y1="40"
                  x2="220"
                  y2="180"
                  stroke="currentColor"
                  strokeDasharray="4 4"
                  strokeWidth="1"
                />
                {/* Right to center */}
                <line
                  x1="400"
                  y1="220"
                  x2="260"
                  y2="220"
                  stroke="currentColor"
                  strokeDasharray="4 4"
                  strokeWidth="1"
                />
                {/* Bottom to center */}
                <line
                  x1="220"
                  y1="400"
                  x2="220"
                  y2="260"
                  stroke="currentColor"
                  strokeDasharray="4 4"
                  strokeWidth="1"
                />
                {/* Left to center */}
                <line
                  x1="40"
                  y1="220"
                  x2="180"
                  y2="220"
                  stroke="currentColor"
                  strokeDasharray="4 4"
                  strokeWidth="1"
                />
              </svg>

              {/* Center Shield with pulsing glow */}
              <div className="relative z-10 flex items-center justify-center">
                {/* Pulse rings */}
                <div className="absolute w-24 h-24 md:w-32 md:h-32 rounded-full bg-accent/5 animate-pulse-ring" />
                <div className="absolute w-20 h-20 md:w-28 md:h-28 rounded-full bg-accent/10 animate-pulse-ring-delayed" />
                <div className="absolute w-16 h-16 md:w-20 md:h-20 rounded-full bg-accent/15" />

                {/* Shield icon container */}
                <div className="relative h-14 w-14 md:h-18 md:w-18 rounded-2xl bg-surface-primary border border-accent/30 flex items-center justify-center shadow-lg shadow-accent/10">
                  <Shield className="h-7 w-7 md:h-9 md:w-9 text-accent" />
                </div>
              </div>

              {/* Orbiting nodes */}
              {nodes.map((node, i) => {
                const positionClasses = {
                  top: 'absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/2',
                  right: 'absolute top-1/2 right-0 translate-x-1/2 -translate-y-1/2',
                  bottom: 'absolute bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2',
                  left: 'absolute top-1/2 left-0 -translate-x-1/2 -translate-y-1/2',
                };

                return (
                  <GSAPReveal
                    key={node.label}
                    className={positionClasses[node.position]}
                    from={{ opacity: 0, scale: 0.6 }}
                    to={{ opacity: 1, scale: 1 }}
                    delay={0.3 + i * 0.12}
                  >
                    <div className="flex items-center gap-2 rounded-xl bg-surface-primary/80 backdrop-blur-sm border border-edge/50 px-3 py-2 md:px-4 md:py-2.5 shadow-sm">
                      <div className="h-6 w-6 md:h-7 md:w-7 rounded-lg bg-accent/10 flex items-center justify-center shrink-0">
                        <node.icon className="h-3 w-3 md:h-3.5 md:w-3.5 text-accent" />
                      </div>
                      <span className="text-[11px] md:text-xs font-medium text-content-primary whitespace-nowrap">
                        {node.label}
                      </span>
                    </div>
                  </GSAPReveal>
                );
              })}
            </div>

            {/* Stats row */}
            <GSAPReveal
              from={{ opacity: 0, y: 20 }}
              to={{ opacity: 1, y: 0 }}
              delay={0.6}
            >
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 md:gap-6 mt-8 pt-8 border-t border-edge/20">
                {stats.map((stat) => (
                  <div key={stat.label} className="text-center">
                    <p className="text-lg md:text-xl font-semibold text-content-primary">
                      {stat.value}
                    </p>
                    <p className="text-xs text-content-tertiary mt-0.5">
                      {stat.label}
                    </p>
                  </div>
                ))}
              </div>
            </GSAPReveal>
          </div>
        </GSAPReveal>
      </div>

    </section>
  );
}
