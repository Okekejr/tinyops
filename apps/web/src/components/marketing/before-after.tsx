'use client';

import { Check, X } from 'lucide-react';
import { GSAPReveal } from '@/components/motion/gsap-animations';

function MessyTerminal() {
  return (
    <div className="rounded-xl border border-danger/20 bg-surface-primary/80 overflow-hidden">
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
    <div className="rounded-xl border border-accent/30 bg-surface-primary/80 overflow-hidden">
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
          <span className="text-content-tertiary ml-auto">142ms</span>
        </div>
      </div>
    </div>
  );
}

export function BeforeAfter() {
  return (
    <section className="py-24 md:py-32 px-6">
      <div className="max-w-6xl mx-auto">
        <GSAPReveal className="text-center mb-14 md:mb-20">
          <p className="text-sm text-accent font-medium mb-4">The difference</p>
          <h2 className="text-3xl md:text-5xl lg:text-6xl font-bold text-content-primary tracking-tighter leading-[0.95]">
            From scripts nobody owns to enforcement that never sleeps.
          </h2>
        </GSAPReveal>

        {/* Side by side cards - Apple style */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Before */}
          <div className="group rounded-3xl border border-edge/20 bg-surface-secondary/20 p-6 md:p-8 opacity-60 hover:opacity-100 transition-opacity duration-500">
            <div className="mb-5">
              <div className="flex items-center gap-2 mb-2">
                <X className="h-4 w-4 text-danger/60" />
                <h3 className="text-lg font-semibold text-content-primary">Before</h3>
              </div>
              <p className="text-sm text-content-tertiary leading-relaxed">
                Scattered scripts, expired webhooks, mystery cron jobs on forgotten instances.
              </p>
            </div>

            <MessyTerminal />

            <ul className="mt-5 space-y-2">
              {[
                'Webhook expired 3 months ago',
                'Running on forgotten EC2',
                'No logs or audit trail',
                'Breaks silently',
              ].map((pain) => (
                <li key={pain} className="flex items-center gap-2 text-xs text-content-tertiary">
                  <X className="h-3 w-3 text-danger/50 shrink-0" />
                  {pain}
                </li>
              ))}
            </ul>
          </div>

          {/* After */}
          <div className="group rounded-3xl border border-accent/20 bg-surface-secondary/20 p-6 md:p-8 transition-opacity duration-500">
            <div className="mb-5">
              <div className="flex items-center gap-2 mb-2">
                <Check className="h-4 w-4 text-accent" />
                <h3 className="text-lg font-semibold text-content-primary">After</h3>
              </div>
              <p className="text-sm text-content-tertiary leading-relaxed">
                Clean YAML rules, version-controlled, running on managed infrastructure.
              </p>
            </div>

            <CleanRule />

            <ul className="mt-5 space-y-2">
              {[
                'Version-controlled in git',
                'Managed infrastructure',
                'Full execution logs',
                'Alerts when it matters',
              ].map((benefit) => (
                <li key={benefit} className="flex items-center gap-2 text-xs text-content-secondary">
                  <Check className="h-3 w-3 text-accent shrink-0" />
                  {benefit}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
