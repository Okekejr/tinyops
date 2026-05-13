'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Plus } from 'lucide-react';
import { GSAPReveal } from '@/components/motion/gsap-animations';
import { cn } from '@/lib/utils';

const faqs = [
  { q: 'What is TinyOps?', a: 'TinyOps lets you define simple rules that automate tasks across your dev stack. Think "GitHub Actions for everything that isn\'t CI/CD." Rules follow a trigger, condition, action pattern.' },
  { q: 'Do I need to write code?', a: 'No. Rules are defined in YAML or via a visual builder. TinyOps is declarative. You describe what should happen, not how.' },
  { q: 'Which integrations are supported?', a: 'GitHub, Vercel, Supabase, Slack, and Email at launch. More integrations ship based on user feedback.' },
  { q: 'Is my data secure?', a: 'All integration credentials are encrypted at rest with AES-256-GCM. We enforce tenant isolation on every API request. Your data never leaves your connected services.' },
  { q: 'Can I self-host TinyOps?', a: 'Not yet. Self-hosting support is planned for a future release. Currently, TinyOps runs on our managed infrastructure.' },
  { q: 'What happens if I exceed my plan limits?', a: 'Rule executions are skipped (not deleted) when you hit your daily limit. You can upgrade at any time to increase your limits.' },
  { q: 'How is this different from Zapier?', a: 'Zapier is a general-purpose automation tool. TinyOps is purpose-built for dev teams. It understands PRs, deployments, billing APIs, and merge policies natively. Rules are version-controlled YAML, not drag-and-drop flows.' },
  { q: 'What about GitHub Actions?', a: 'GitHub Actions runs CI/CD pipelines. TinyOps handles everything else. Cost monitoring, PR quality checks, deploy notifications, policy enforcement, and cross-service automation that doesn\'t belong in your CI config.' },
];

export function FaqSection() {
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <section id="faq" className="py-28 md:py-36 px-6">
      <div className="max-w-5xl mx-auto grid md:grid-cols-[320px_1fr] gap-16">
        <GSAPReveal className="md:sticky md:top-28 md:self-start">
          <p className="text-sm text-accent font-medium mb-4">FAQ</p>
          <h2 className="text-4xl md:text-5xl font-bold text-content-primary tracking-tighter leading-[0.95] mb-5">
            Questions?
            <br />
            Answers.
          </h2>
          <p className="text-sm text-content-tertiary leading-relaxed">
            Everything you need to know about TinyOps.
          </p>
        </GSAPReveal>

        <div className="space-y-px rounded-2xl overflow-hidden border border-edge/20">
          {faqs.map((faq) => (
            <button
              key={faq.q}
              onClick={() => setOpenId(openId === faq.q ? null : faq.q)}
              aria-expanded={openId === faq.q}
              className="w-full px-6 py-5 text-left bg-surface-secondary/5 border-b border-edge/15 last:border-b-0 transition-colors hover:bg-surface-secondary/15"
            >
              <div className="flex items-start justify-between gap-4">
                <span className="text-sm font-medium text-content-primary">{faq.q}</span>
                <Plus className={cn(
                  'h-4 w-4 shrink-0 transition-all duration-200 text-content-tertiary',
                  openId === faq.q && 'rotate-45 text-accent'
                )} />
              </div>
              <AnimatePresence initial={false}>
                {openId === faq.q && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ height: { duration: 0.35, ease: [0.16, 1, 0.3, 1] }, opacity: { duration: 0.25 } }}
                    className="overflow-hidden"
                  >
                    <p className="text-sm text-content-tertiary leading-relaxed mt-3 pr-10 max-w-[55ch]">{faq.a}</p>
                  </motion.div>
                )}
              </AnimatePresence>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
