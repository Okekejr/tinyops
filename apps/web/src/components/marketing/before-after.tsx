'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowRight, Check, X, Zap } from 'lucide-react';
import { GSAPReveal } from '@/components/motion/gsap-animations';
import { cn } from '@/lib/utils';

function MessyTerminal() {
  return (
    <div className="rounded-xl border border-danger/20 bg-surface-primary overflow-hidden">
      <div className="flex items-center gap-1.5 px-3 py-2 bg-danger/5 border-b border-danger/10">
        <div className="h-2 w-2 rounded-full bg-danger/40" />
        <div className="h-2 w-2 rounded-full bg-warning/40" />
        <div className="h-2 w-2 rounded-full bg-content-tertiary/20" />
        <span className="ml-2 text-[9px] text-danger/60 font-mono">scripts/check-vercel-costs.sh</span>
      </div>
      <div className="p-3 font-mono text-[10px] leading-relaxed space-y-0.5 text-content-tertiary">
        <div><span className="text-danger/60">#!/bin/bash</span></div>
        <div><span className="text-content-tertiary/40"># TODO: someone please fix this</span></div>
        <div><span className="text-content-tertiary/40"># last updated: ???</span></div>
        <div>COST=$(curl -s vercel.com/api/billing <span className="text-danger/40">2&gt;/dev/null</span>)</div>
        <div>if [ <span className="text-warning">&quot;$COST&quot;</span> -gt 50 ]; then</div>
        <div>{'  '}curl -X POST slack.com/webhook <span className="text-danger/40 line-through">$OLD_URL</span></div>
        <div>{'  '}<span className="text-content-tertiary/30"># webhook URL expired 3 months ago</span></div>
        <div>fi</div>
        <div className="pt-1 text-danger/50">crontab: 0 9 * * * /home/deploy/scripts/check.sh</div>
        <div className="text-danger/30 italic">^ running on an EC2 instance nobody remembers</div>
      </div>
    </div>
  );
}

function CleanRule() {
  return (
    <div className="rounded-xl border border-accent/30 bg-surface-primary overflow-hidden glow-accent">
      <div className="flex items-center gap-1.5 px-3 py-2 bg-accent/5 border-b border-accent/10">
        <div className="h-2 w-2 rounded-full bg-[#28c840]" />
        <div className="h-2 w-2 rounded-full bg-[#28c840]" />
        <div className="h-2 w-2 rounded-full bg-[#28c840]" />
        <span className="ml-2 text-[9px] text-accent font-mono">vercel-cost-guard.yaml</span>
        <span className="ml-auto text-[7px] bg-accent/10 text-accent px-1.5 py-0.5 rounded font-medium">LIVE</span>
      </div>
      <div className="p-3 font-mono text-[10px] leading-relaxed">
        <div><span className="text-accent">name</span><span className="text-content-tertiary">: vercel-cost-guard</span></div>
        <div><span className="text-accent">trigger</span><span className="text-content-tertiary">:</span></div>
        <div><span className="text-content-tertiary">{'  '}type: </span><span className="text-warning">schedule</span></div>
        <div><span className="text-content-tertiary">{'  '}cron: </span><span className="text-warning">&quot;0 9 * * *&quot;</span></div>
        <div><span className="text-accent">condition</span><span className="text-content-tertiary">:</span></div>
        <div><span className="text-content-tertiary">{'  '}check: </span><span className="text-content-secondary">billing.mtd &gt; 50</span></div>
        <div><span className="text-accent">action</span><span className="text-content-tertiary">:</span></div>
        <div><span className="text-content-tertiary">{'  '}method: </span><span className="text-content-secondary">slack.send_message</span></div>
      </div>
      <div className="px-3 py-2 border-t border-accent/10 bg-accent/[0.02]">
        <div className="flex items-center gap-1.5 text-[9px]">
          <div className="h-1.5 w-1.5 rounded-full bg-[#28c840]" />
          <span className="text-[#28c840] font-medium">Last run: 2m ago</span>
          <span className="text-content-tertiary ml-auto">142ms &middot; $42 under budget</span>
        </div>
      </div>
    </div>
  );
}

export function BeforeAfter() {
  const [showAfter, setShowAfter] = useState(false);

  return (
    <section className="py-24 md:py-32 px-6 relative overflow-hidden">
      <div className="absolute inset-0 bg-cross-grid opacity-[0.02]" />
      <div className="relative max-w-5xl mx-auto">
        <GSAPReveal className="text-center mb-16">
          <p className="text-sm text-accent font-medium uppercase tracking-wider mb-4">The difference</p>
          <h2 className="text-3xl md:text-5xl font-bold text-content-primary tracking-tight">
            From duct tape to declarative
          </h2>
          <p className="text-sm text-content-tertiary mt-4 max-w-lg mx-auto">
            Replace scattered scripts, expired webhooks, and mystery cron jobs with clean, version-controlled YAML rules.
          </p>
        </GSAPReveal>

        {/* Toggle */}
        <div className="flex justify-center mb-10">
          <div className="inline-flex items-center rounded-full border border-edge bg-surface-secondary/30 p-1">
            <button
              onClick={() => setShowAfter(false)}
              className={cn(
                'px-5 py-2 rounded-full text-xs font-medium transition-all',
                !showAfter ? 'bg-surface-primary text-content-primary shadow-sm' : 'text-content-tertiary hover:text-content-secondary'
              )}
            >
              <X className="h-3 w-3 inline mr-1.5" />
              Before
            </button>
            <button
              onClick={() => setShowAfter(true)}
              className={cn(
                'px-5 py-2 rounded-full text-xs font-medium transition-all',
                showAfter ? 'bg-accent text-surface-primary shadow-sm' : 'text-content-tertiary hover:text-content-secondary'
              )}
            >
              <Check className="h-3 w-3 inline mr-1.5" />
              After
            </button>
          </div>
        </div>

        {/* Card area */}
        <div className="max-w-xl mx-auto">
          <AnimatePresence mode="wait">
            {!showAfter ? (
              <motion.div
                key="before"
                initial={{ opacity: 0, x: -20, filter: 'blur(6px)' }}
                animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }}
                exit={{ opacity: 0, x: 20, filter: 'blur(6px)' }}
                transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
              >
                <MessyTerminal />
                <div className="mt-6 grid grid-cols-2 gap-3">
                  {[
                    'Webhook URL expired 3 months ago',
                    'Running on a forgotten EC2 instance',
                    'No execution logs or audit trail',
                    'Breaks silently, nobody knows',
                  ].map((pain) => (
                    <div key={pain} className="flex items-start gap-2 text-xs text-content-tertiary">
                      <X className="h-3.5 w-3.5 text-danger/50 mt-0.5 shrink-0" />
                      <span>{pain}</span>
                    </div>
                  ))}
                </div>
              </motion.div>
            ) : (
              <motion.div
                key="after"
                initial={{ opacity: 0, x: 20, filter: 'blur(6px)' }}
                animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }}
                exit={{ opacity: 0, x: -20, filter: 'blur(6px)' }}
                transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
              >
                <CleanRule />
                <div className="mt-6 grid grid-cols-2 gap-3">
                  {[
                    'Version-controlled in git',
                    'Runs on managed infrastructure',
                    'Full execution logs per run',
                    'Alerts in Slack when it matters',
                  ].map((benefit) => (
                    <div key={benefit} className="flex items-start gap-2 text-xs text-content-secondary">
                      <Check className="h-3.5 w-3.5 text-accent mt-0.5 shrink-0" />
                      <span>{benefit}</span>
                    </div>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Transformation arrow */}
        <GSAPReveal className="flex justify-center mt-10">
          <button
            onClick={() => setShowAfter(!showAfter)}
            className="group inline-flex items-center gap-2 text-xs text-content-tertiary hover:text-accent transition-colors"
          >
            <span>{showAfter ? 'See the mess' : 'See the fix'}</span>
            <div className="h-7 w-7 rounded-full border border-edge group-hover:border-accent/30 flex items-center justify-center transition-all group-hover:bg-accent/5">
              <ArrowRight className="h-3 w-3 group-hover:translate-x-0.5 transition-transform" />
            </div>
          </button>
        </GSAPReveal>
      </div>
    </section>
  );
}
