'use client';

import { motion } from 'framer-motion';
import { ChangelogPill } from './changelog-pill';
import { InteractiveHero } from './interactive-hero';

export function HeroSection() {
  return (
    <section id="main-content" className="relative overflow-hidden pt-32 md:pt-40 pb-0 px-6">
      <div className="relative flex flex-col items-center text-center gap-6 mb-16 md:mb-20">
        <ChangelogPill />

        <motion.h1
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
          className="text-5xl md:text-7xl lg:text-8xl font-bold tracking-tight text-content-primary leading-[1.05]"
        >
          Automated guardrails
          <br />
          for your dev stack
        </motion.h1>

        <motion.p
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, delay: 0.2, ease: [0.16, 1, 0.3, 1] }}
          className="text-base md:text-lg text-content-tertiary max-w-xl mx-auto leading-relaxed"
        >
          Define rules in YAML. Connect GitHub, Vercel, Slack. TinyOps watches costs, PRs, and deploys while you ship.
        </motion.p>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 60 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 1, delay: 0.4, ease: [0.16, 1, 0.3, 1] }}
      >
        <InteractiveHero />
      </motion.div>
    </section>
  );
}
