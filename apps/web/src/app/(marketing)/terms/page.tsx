import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Terms of Service — TinyOps',
};

export default function TermsPage() {
  return (
    <main className="min-h-screen bg-surface-primary pt-32 pb-24 px-6">
      <article className="max-w-2xl mx-auto">
        <h1 className="text-2xl font-bold text-content-primary tracking-tight mb-2">Terms of Service</h1>
        <p className="text-xs text-content-tertiary mb-10">Last updated: April 2026</p>

        <div className="space-y-8 text-sm text-content-secondary leading-relaxed">
          <section>
            <h2 className="text-base font-semibold text-content-primary mb-3">1. Service Description</h2>
            <p>
              TinyOps is a policy enforcement platform for engineering teams. It allows you to define
              trigger → condition → action rules that automate monitoring, enforcement, and notifications
              across your development stack. The service connects to third-party providers (GitHub, Vercel,
              Supabase, Slack, Email) via their APIs to execute rules on your behalf.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-content-primary mb-3">2. Beta Status</h2>
            <p>
              TinyOps is currently in beta. The service may change significantly, experience downtime,
              or be discontinued. We make no guarantees about uptime, data retention, or feature stability
              during the beta period. Use in production environments is at your own risk.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-content-primary mb-3">3. Acceptable Use</h2>
            <p>
              You agree to use TinyOps only for lawful purposes and in accordance with these terms.
              You must not use the service to violate any applicable laws, send spam or unsolicited
              communications, attempt to access other users&apos; data, or interfere with the service&apos;s
              operation.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-content-primary mb-3">4. Data Handling</h2>
            <p>
              All integration credentials are encrypted at rest using AES-256-GCM. We enforce tenant
              isolation on every API request — your data is never accessible to other users. Rule
              execution data (logs, results) is retained for the duration of your account. See our{' '}
              <Link href="/privacy" className="text-accent hover:underline">Privacy Policy</Link>{' '}
              for full details on data collection and processing.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-content-primary mb-3">5. Account & Authentication</h2>
            <p>
              You are responsible for maintaining the security of your account credentials. When you
              authenticate via GitHub OAuth, TinyOps requests read-only access to your repositories
              and organization membership. We never push code, modify repositories, or take write
              actions on your GitHub account unless explicitly configured in a rule action.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-content-primary mb-3">6. Limitation of Liability</h2>
            <p>
              TinyOps is provided &quot;as is&quot; without warranties of any kind. We are not liable for any
              damages arising from the use or inability to use the service, including but not limited to
              data loss, service interruptions, or actions taken by rules you configure. You are
              responsible for testing rules before deploying them in production.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-content-primary mb-3">7. Changes to Terms</h2>
            <p>
              We may update these terms as the service evolves. Significant changes will be communicated
              via email or in-app notification. Continued use after changes constitutes acceptance.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-content-primary mb-3">8. Contact</h2>
            <p>
              Questions about these terms? Email us at{' '}
              <a href="mailto:hello@tinyops.dev" className="text-accent hover:underline">hello@tinyops.dev</a>.
            </p>
          </section>
        </div>
      </article>
    </main>
  );
}
