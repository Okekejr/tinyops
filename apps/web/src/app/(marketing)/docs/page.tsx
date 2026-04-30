'use client';

import Link from 'next/link';
import { ArrowLeft, BookOpen, Code, Plug, Webhook } from 'lucide-react';
import { ScrollFadeIn, ScrollStaggerList, ScrollStaggerItem } from '@/components/motion/scroll-fade-in';
import { Logo } from '@/components/brand/logo';

const sections = [
  {
    id: 'getting-started',
    icon: BookOpen,
    title: 'Getting Started',
    content: [
      { heading: 'Sign up', text: 'Create a free account at tinyops.dev. No credit card required.' },
      { heading: 'Connect an integration', text: 'Go to Integrations and connect GitHub, Vercel, Supabase, Slack, or use the built-in email provider.' },
      { heading: 'Create a rule', text: 'Use the visual builder or write YAML directly. Each rule follows the trigger → condition → action pattern.' },
      { heading: 'Test and enable', text: 'Use the "Test Run" button to verify your rule works, then enable it.' },
    ],
  },
  {
    id: 'yaml-reference',
    icon: Code,
    title: 'YAML Rule Reference',
    content: [
      { heading: 'Triggers', text: 'schedule (cron expression), webhook (event name), poll (interval like "5m", "1h", "1d"). Each rule has exactly one trigger.' },
      { heading: 'Conditions', text: 'Optional. Check a value from a provider using operators: gt, lt, eq, gte, lte, contains, not_contains, matches, none_match, any_match, is_empty, is_not_empty.' },
      { heading: 'Actions', text: 'Execute an action on a provider. Template variables: {{condition.result}}, {{org.owner.email}}, {{rule.name}}, {{now}}, {{trigger.data.*}}.' },
    ],
  },
  {
    id: 'integrations',
    icon: Plug,
    title: 'Integration Guides',
    content: [
      { heading: 'GitHub', text: 'Connect via OAuth or Personal Access Token. Supports PR checks (files, labels, review status), repo metrics (issues, PRs), and actions (comments, issues, labels). Webhook events: pull_request.opened, push, issues.opened, workflow_run.completed.' },
      { heading: 'Vercel', text: 'Connect via API token (Account Settings → Tokens). Checks: billing (MTD, projected), deployment (status, domain), usage (bandwidth, serverless invocations). Actions: redeploy, rollback.' },
      { heading: 'Supabase', text: 'Connect via project URL + service role key. Checks: table row counts, auth users, DB size, storage usage. No actions in v1 (data source only).' },
      { heading: 'Slack', text: 'Connect via OAuth (bot token). Actions: send_message (to channel), send_dm, upload_file. Check: channel member count.' },
      { heading: 'Email', text: 'Built-in provider (always available). Action: send email with to, subject, and body params. Powered by Resend.' },
    ],
  },
  {
    id: 'webhooks',
    icon: Webhook,
    title: 'Webhook API',
    content: [
      { heading: 'Webhook URL format', text: 'POST https://api.tinyops.dev/api/webhooks/:ruleId/:secret — each webhook rule gets a unique URL with a secret token.' },
      { heading: 'Payload', text: 'The JSON body of the webhook request becomes the trigger data. Condition checks evaluate against this payload.' },
      { heading: 'Idempotency', text: 'Include X-Delivery-Id header to prevent duplicate processing. TinyOps deduplicates by ruleId + deliveryId.' },
      { heading: 'Security', text: 'Keep your webhook secret private. Rotate it from the rule detail page if compromised.' },
    ],
  },
];

export default function DocsPage() {
  return (
    <main className="min-h-screen bg-surface-primary">
      <nav className="fixed top-0 inset-x-0 z-50 pt-3 px-4 md:px-6">
        <div className="max-w-4xl mx-auto flex items-center justify-between h-14 px-5 rounded-2xl border border-edge/20 bg-surface-primary/30 backdrop-blur-md">
          <Link href="/"><Logo size="sm" /></Link>
          <Link href="/" className="text-xs text-content-tertiary hover:text-content-secondary transition-colors flex items-center gap-1">
            <ArrowLeft className="h-3 w-3" />
            Home
          </Link>
        </div>
      </nav>

      <div className="max-w-4xl mx-auto px-6 pt-24 pb-16">
        <ScrollFadeIn>
          <Link href="/" className="inline-flex items-center gap-1.5 text-xs text-content-tertiary hover:text-content-secondary mb-8 transition-colors">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to home
          </Link>
          <h1 className="text-4xl font-bold text-content-primary tracking-tight mb-4">Documentation</h1>
          <p className="text-lg text-content-secondary mb-12">Everything you need to get started with TinyOps.</p>
        </ScrollFadeIn>

        <div className="flex gap-12">
          <aside className="hidden lg:block w-48 shrink-0 sticky top-20 self-start">
            <nav className="space-y-1">
              {sections.map((s) => (
                <a
                  key={s.id}
                  href={`#${s.id}`}
                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary/50 transition-colors"
                >
                  <s.icon className="h-3.5 w-3.5" />
                  {s.title}
                </a>
              ))}
            </nav>
          </aside>

          <div className="flex-1 min-w-0 space-y-16">
            {sections.map((section) => (
              <ScrollFadeIn key={section.id} className="scroll-mt-20" >
                <div id={section.id}>
                  <div className="flex items-center gap-3 mb-6">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/10">
                      <section.icon className="h-4.5 w-4.5 text-accent" />
                    </div>
                    <h2 className="text-xl font-semibold text-content-primary">{section.title}</h2>
                  </div>
                  <ScrollStaggerList className="space-y-4">
                    {section.content.map((item) => (
                      <ScrollStaggerItem key={item.heading}>
                        <div className="rounded-xl border border-edge p-5 bg-surface-secondary/20">
                          <h3 className="text-sm font-semibold text-content-primary mb-1.5">{item.heading}</h3>
                          <p className="text-sm text-content-tertiary leading-relaxed">{item.text}</p>
                        </div>
                      </ScrollStaggerItem>
                    ))}
                  </ScrollStaggerList>
                </div>
              </ScrollFadeIn>
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}
