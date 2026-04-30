'use client';

import { GSAPStagger } from '@/components/motion/gsap-animations';
import { Github, Triangle, Database, MessageSquare, Mail } from 'lucide-react';

const integrations = [
  { name: 'GitHub', Icon: Github, status: 'active' as const },
  { name: 'Vercel', Icon: Triangle, status: 'active' as const },
  { name: 'Supabase', Icon: Database, status: 'active' as const },
  { name: 'Slack', Icon: MessageSquare, status: 'active' as const },
  { name: 'Email', Icon: Mail, status: 'active' as const },
  { name: 'PagerDuty', Icon: null, status: 'inactive' as const },
  { name: 'Linear', Icon: null, status: 'inactive' as const },
  { name: 'Datadog', Icon: null, status: 'inactive' as const },
  { name: 'Jira', Icon: null, status: 'inactive' as const },
  { name: 'Discord', Icon: null, status: 'inactive' as const },
  { name: 'Terraform', Icon: null, status: 'inactive' as const },
  { name: 'Opsgenie', Icon: null, status: 'inactive' as const },
  { name: 'Railway', Icon: null, status: 'inactive' as const },
  { name: 'Neon', Icon: null, status: 'inactive' as const },
  { name: 'Render', Icon: null, status: 'inactive' as const },
  { name: 'Resend', Icon: null, status: 'inactive' as const },
  { name: 'Planetscale', Icon: null, status: 'inactive' as const },
  { name: 'VS Code', Icon: null, status: 'inactive' as const },
];

export function IntegrationGrid() {
  return (
    <section className="py-24 md:py-32 px-6">
      <div className="max-w-5xl mx-auto text-center">
        <p className="text-sm text-accent font-medium uppercase tracking-wider mb-4">Integrations</p>
        <h2 className="text-3xl md:text-5xl font-bold text-content-primary tracking-tight mb-4">
          Works with your entire stack
        </h2>
        <p className="text-sm text-content-secondary mb-12 max-w-lg mx-auto">
          5 integrations at launch. Connect your tools and let TinyOps orchestrate across them.
        </p>

        <GSAPStagger
          className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2 md:gap-3 max-w-3xl mx-auto"
          stagger={0.04}
          from={{ opacity: 0, scale: 0.8 }}
          to={{ opacity: 1, scale: 1 }}
        >
          {integrations.map((item) => (
            <div
              key={item.name}
              className={`group flex flex-col items-center justify-center rounded-xl border p-3 md:p-4 aspect-square transition-all ${
                item.status === 'active'
                  ? 'border-accent/20 bg-accent/[0.03] hover:bg-accent/[0.06] hover:border-accent/30'
                  : 'border-edge/50 bg-surface-secondary/20 opacity-40'
              }`}
            >
              {item.Icon ? (
                <item.Icon className="h-5 w-5 md:h-6 md:w-6 mb-1.5 text-content-primary" />
              ) : (
                <div className="h-5 w-5 md:h-6 md:w-6 mb-1.5 rounded bg-surface-secondary/60 flex items-center justify-center">
                  <span className="text-[8px] font-bold text-content-tertiary">{item.name.charAt(0)}</span>
                </div>
              )}
              <span className={`text-[9px] md:text-[10px] font-medium leading-tight text-center ${
                item.status === 'active' ? 'text-content-primary' : 'text-content-tertiary'
              }`}>
                {item.name}
              </span>
            </div>
          ))}
        </GSAPStagger>
      </div>
    </section>
  );
}
