'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Clock, Zap, ArrowRight } from 'lucide-react';
import { CopyButton } from '@/components/ui/copy-button';
import { cn } from '@/lib/utils';

const yamlContent = `name: vercel-cost-guard
trigger:
  type: schedule
  cron: "0 9 * * *"
condition:
  provider: vercel
  check: billing.mtd
  operator: gt
  value: 50
action:
  provider: slack
  method: send_message
  params:
    channel: "#alerts"
    message: "Vercel bill hit \${{condition.result}}"`;

const tabs = [
  { id: 'yaml', label: 'YAML' },
  { id: 'visual', label: 'Visual' },
  { id: 'execution', label: 'Execution' },
] as const;

type TabId = typeof tabs[number]['id'];

function YAMLTab() {
  return (
    <div className="relative">
      <div className="absolute top-2 right-2">
        <CopyButton value={yamlContent} />
      </div>
      <pre className="p-4 text-[11px] font-mono text-content-secondary leading-relaxed overflow-x-auto">
        {yamlContent.split('\n').map((line, i) => (
          <div key={i} className="flex">
            <span className="select-none w-5 text-content-tertiary/30 text-right mr-3 tabular-nums text-[10px]">{i + 1}</span>
            <span>{line.replace(/^(\w+):/gm, (_, key) => `<ACCENT>${key}</ACCENT>:`)
              .split(/(<ACCENT>.*?<\/ACCENT>|".*?")/g)
              .map((part, j) => {
                if (part.startsWith('<ACCENT>')) return <span key={j} className="text-accent">{part.replace(/<\/?ACCENT>/g, '')}</span>;
                if (part.startsWith('"')) return <span key={j} className="text-[#febc2e]">{part}</span>;
                return <span key={j}>{part}</span>;
              })
            }</span>
          </div>
        ))}
      </pre>
    </div>
  );
}

function VisualTab() {
  return (
    <div className="p-4 space-y-3">
      {[
        { step: 'When', icon: Clock, label: 'Schedule', desc: 'Every day at 9:00 AM', color: 'text-blue-400', bg: 'bg-blue-400/10 border-blue-400/20' },
        { step: 'If', icon: Zap, label: 'Vercel billing.mtd > $50', desc: 'Check month-to-date spend', color: 'text-accent', bg: 'bg-accent/10 border-accent/20' },
        { step: 'Then', icon: ArrowRight, label: 'Slack → #alerts', desc: 'Send budget alert message', color: 'text-purple-400', bg: 'bg-purple-400/10 border-purple-400/20' },
      ].map((item, i) => (
        <div key={item.step}>
          <div className={cn("rounded-lg border p-3 flex items-start gap-3", item.bg)}>
            <div className={cn("mt-0.5 h-6 w-6 rounded-md flex items-center justify-center shrink-0", item.bg)}>
              <item.icon className={cn("h-3.5 w-3.5", item.color)} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[9px] font-mono text-content-tertiary uppercase">{item.step}</span>
                <span className="text-[11px] font-medium text-content-primary">{item.label}</span>
              </div>
              <p className="text-[9px] text-content-tertiary mt-0.5">{item.desc}</p>
            </div>
          </div>
          {i < 2 && (
            <div className="flex justify-center py-1">
              <div className="h-3 w-px bg-edge" />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function ExecutionTab() {
  return (
    <div className="p-4 space-y-3">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <div className="h-2 w-2 rounded-full bg-[#28c840]" />
          <span className="text-[11px] font-medium text-content-primary">Execution #1,247</span>
        </div>
        <span className="text-[9px] text-content-tertiary">142ms · 2 min ago</span>
      </div>

      {[
        { label: 'Trigger', status: 'success', detail: 'Schedule fired at 09:00 UTC' },
        { label: 'Condition', status: 'success', detail: 'billing.mtd = $42 (≤ $50) — skipped action' },
        { label: 'Action', status: 'skipped', detail: 'Threshold not exceeded — no notification sent' },
      ].map((step) => (
        <div key={step.label} className="rounded-md border border-edge bg-surface-secondary/30 px-3 py-2">
          <div className="flex items-center justify-between mb-0.5">
            <span className="text-[9px] font-mono text-content-tertiary uppercase">{step.label}</span>
            <span className={cn(
              "text-[8px] font-medium px-1.5 py-0.5 rounded",
              step.status === 'success' ? 'bg-[#28c840]/10 text-[#28c840]' :
              step.status === 'skipped' ? 'bg-surface-secondary text-content-tertiary' :
              'bg-[#ff5f57]/10 text-[#ff5f57]'
            )}>
              {step.status}
            </span>
          </div>
          <p className="text-[9px] text-content-secondary">{step.detail}</p>
        </div>
      ))}
    </div>
  );
}

export function RuleTabs() {
  const [active, setActive] = useState<TabId>('yaml');

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary/30 overflow-hidden glow-accent">
      <div className="flex items-center border-b border-edge bg-surface-primary/40">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActive(tab.id)}
            className={cn(
              "relative px-4 py-2.5 text-[11px] font-medium transition-colors",
              active === tab.id ? "text-accent" : "text-content-tertiary hover:text-content-secondary"
            )}
          >
            {tab.label}
            {active === tab.id && (
              <motion.div
                layoutId="rule-tab-indicator"
                className="absolute bottom-0 inset-x-0 h-0.5 bg-accent"
                transition={{ type: 'spring', stiffness: 400, damping: 30 }}
              />
            )}
          </button>
        ))}
      </div>
      <motion.div
        key={active}
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
      >
        {active === 'yaml' && <YAMLTab />}
        {active === 'visual' && <VisualTab />}
        {active === 'execution' && <ExecutionTab />}
      </motion.div>
    </div>
  );
}
