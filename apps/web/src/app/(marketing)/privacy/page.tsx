import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Privacy Policy — TinyOps',
};

export default function PrivacyPage() {
  return (
    <main className="min-h-screen bg-surface-primary pt-32 pb-24 px-6">
      <article className="max-w-2xl mx-auto">
        <h1 className="text-2xl font-bold text-content-primary tracking-tight mb-2">Privacy Policy</h1>
        <p className="text-xs text-content-tertiary mb-10">Last updated: April 2026</p>

        <div className="space-y-8 text-sm text-content-secondary leading-relaxed">
          <section>
            <h2 className="text-base font-semibold text-content-primary mb-3">What We Collect</h2>
            <ul className="list-disc pl-5 space-y-2">
              <li><strong className="text-content-primary">Account information:</strong> Email address, display name, and avatar URL (from GitHub OAuth or manual entry).</li>
              <li><strong className="text-content-primary">GitHub profile:</strong> When you authenticate via GitHub, we receive your public profile, email, and organization membership. We request read-only access.</li>
              <li><strong className="text-content-primary">Integration credentials:</strong> API keys and tokens for connected services (Vercel, Supabase, Slack, etc.). These are encrypted at rest with AES-256-GCM.</li>
              <li><strong className="text-content-primary">Rule execution data:</strong> Logs of rule triggers, conditions evaluated, and actions taken. This data is scoped to your organization.</li>
              <li><strong className="text-content-primary">Usage analytics:</strong> Page views and performance metrics via Vercel Speed Insights. No personally identifiable information is collected by analytics.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-base font-semibold text-content-primary mb-3">How We Store It</h2>
            <ul className="list-disc pl-5 space-y-2">
              <li><strong className="text-content-primary">Database:</strong> PostgreSQL hosted on Railway. All data is tenant-isolated — every API request is scoped to your organization.</li>
              <li><strong className="text-content-primary">Encryption:</strong> Integration credentials are encrypted at rest using AES-256-GCM. Passwords are hashed with bcrypt (cost factor 12).</li>
              <li><strong className="text-content-primary">Sessions:</strong> JWT-based sessions via NextAuth. No server-side session storage. Tokens expire after 24 hours.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-base font-semibold text-content-primary mb-3">Third Parties</h2>
            <p className="mb-3">We share data only with services required to operate TinyOps:</p>
            <ul className="list-disc pl-5 space-y-2">
              <li><strong className="text-content-primary">Vercel:</strong> Frontend hosting and deployment. Receives page view analytics.</li>
              <li><strong className="text-content-primary">Railway:</strong> Database hosting. Stores all application data.</li>
              <li><strong className="text-content-primary">Resend:</strong> Transactional email delivery (password resets, notifications). Receives recipient email addresses.</li>
              <li><strong className="text-content-primary">GitHub:</strong> OAuth authentication provider. We do not share your data with GitHub beyond what their OAuth flow requires.</li>
            </ul>
            <p className="mt-3">We do not sell your data. We do not use your data for advertising.</p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-content-primary mb-3">Cookies</h2>
            <p>
              TinyOps uses a single session cookie for authentication (managed by NextAuth). We do not
              use tracking cookies, advertising cookies, or third-party cookie services. The session
              cookie is HTTP-only, secure, and expires when your JWT token expires (24 hours).
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-content-primary mb-3">Data Deletion</h2>
            <p>
              You can request deletion of your account and all associated data by emailing{' '}
              <a href="mailto:hello@tinyops.dev" className="text-accent hover:underline">hello@tinyops.dev</a>.
              Upon request, we will delete your account, organization data, rule configurations,
              execution logs, and integration credentials within 30 days. Backups may retain data for
              up to 90 days after deletion.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-content-primary mb-3">Changes to This Policy</h2>
            <p>
              We may update this policy as our practices evolve. Significant changes will be communicated
              via email. See our{' '}
              <Link href="/terms" className="text-accent hover:underline">Terms of Service</Link>{' '}
              for the full legal framework.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-content-primary mb-3">Contact</h2>
            <p>
              Privacy questions? Email us at{' '}
              <a href="mailto:hello@tinyops.dev" className="text-accent hover:underline">hello@tinyops.dev</a>.
            </p>
          </section>
        </div>
      </article>
    </main>
  );
}
