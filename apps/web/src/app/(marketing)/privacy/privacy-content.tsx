'use client';

import { Shield } from 'lucide-react';
import { useScrollSpy } from '@/hooks/use-scroll-spy';
import { LegalLayout } from '@/components/legal/legal-layout';
import { LegalSection } from '@/components/legal/legal-section';
import { SummaryCard } from '@/components/legal/summary-card';
import { LegalNav } from '@/components/legal/legal-nav';
import { LegalPageShell } from '@/components/legal/legal-page-shell';

/* ============================== SECTION CONFIG ============================== */

const sectionIds = [
  'what-we-collect',
  'how-we-store',
  'data-retention',
  'how-we-use',
  'subprocessors',
  'cookies',
  'your-rights',
  'legal-basis',
  'international-transfers',
  'security-practices',
  'dpa',
  'disconnect',
  'children',
  'automated-decisions',
  'changes',
  'faq',
  'contact',
];

const sections = [
  { id: 'what-we-collect', title: 'What We Collect' },
  { id: 'how-we-store', title: 'How We Store Your Data' },
  { id: 'data-retention', title: 'Data Retention' },
  { id: 'how-we-use', title: 'How We Use Your Data' },
  { id: 'subprocessors', title: 'Third-Party Services (Subprocessors)' },
  { id: 'cookies', title: 'Cookies' },
  { id: 'your-rights', title: 'Your Rights' },
  { id: 'legal-basis', title: 'Legal Basis for Processing (GDPR)' },
  { id: 'international-transfers', title: 'International Data Transfers' },
  { id: 'security-practices', title: 'Security Practices' },
  { id: 'dpa', title: 'Data Processing Agreement (DPA)' },
  { id: 'disconnect', title: 'What Happens When You Disconnect' },
  { id: 'children', title: "Children's Privacy" },
  { id: 'automated-decisions', title: 'Automated Decision-Making' },
  { id: 'changes', title: 'Changes to This Policy' },
  { id: 'faq', title: 'Privacy FAQ' },
  { id: 'contact', title: 'Contact' },
];

const summaryItems = [
  'AES-256-GCM encryption for all credentials at rest',
  'No tracking cookies, no advertising, no data selling',
  'Single HTTP-only session cookie (24h expiry)',
  'Full GDPR and CCPA compliance with 30/45-day response',
];


/* ============================== MAIN COMPONENT ============================== */

export function PrivacyContent() {
  const activeSection = useScrollSpy(sectionIds);

  return (
    <LegalPageShell>
      <LegalLayout
        title="Privacy Policy"
        lastUpdated="May 2026"
        effectiveDate="May 2026"
        sections={sections}
        activeSection={activeSection}
        summaryItems={summaryItems}
        summaryIcon={<Shield className="w-5 h-5 text-accent" />}
        crossLink={{ href: '/terms', label: 'Terms of Service' }}
      >
        <SummaryCard
          icon={Shield}
          title="Privacy at a Glance"
          items={summaryItems}
          disclaimer="This summary is for convenience only. The full policy below governs."
          className="mb-8"
        />

        {/* Section 1: What We Collect */}
        <LegalSection
          id="what-we-collect"
          number="1"
          title="What We Collect"
        >
          <p>
            TinyOps collects the minimum data required to provide our service. Below is a comprehensive breakdown of every category of data we process.
          </p>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">1.1 Account Information</h3>
          <p>
            Email address, display name, avatar URL, and hashed password (bcrypt cost 12). When you authenticate via GitHub OAuth, we receive your public profile, email, and organization membership.
          </p>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">1.2 Organization Data</h3>
          <p>
            Organization name, slug, plan tier, billing status, and member roles. All data is tenant-isolated by organization ID.
          </p>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">1.3 Team Invitations</h3>
          <p>
            Invitee email, role, invitation token (hashed), expiration timestamp, and invitation status.
          </p>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">1.4 Integration Credentials</h3>
          <p>
            API keys and OAuth tokens for connected services (GitHub, Vercel, Supabase, Slack). All credentials are encrypted at rest using <strong>AES-256-GCM</strong> with per-organization encryption keys. We also store integration configuration (selected repos, channels, projects).
          </p>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">1.5 GitHub Data</h3>
          <p>
            Repository metadata (name, visibility, language, default branch), pull request metadata (title, author, state, labels, review status), commit statuses, and workflow run data (status, conclusion, timing).
          </p>
          <p className="mt-2">
            <strong>Write actions:</strong> TinyOps may perform the following write actions on your behalf when configured in rules: post PR comments, create/close issues, add/remove labels, and update commit statuses.
          </p>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">1.6 Vercel Data</h3>
          <p>
            Project billing information, deployment metadata (status, URL, timing, branch), and bandwidth usage metrics.
          </p>
          <p className="mt-2">
            <strong>Write actions:</strong> When configured, TinyOps may trigger redeployments and rollbacks on your behalf.
          </p>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">1.7 Slack Data</h3>
          <p>
            Channel counts and channel names for rule targeting. We do not read message content.
          </p>
          <p className="mt-2">
            <strong>Write actions:</strong> When configured, TinyOps may send messages to channels, send direct messages, and upload files on your behalf.
          </p>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">1.8 Supabase Data</h3>
          <p>
            Table counts and authenticated user counts for monitoring rules. We do not access row-level data.
          </p>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">1.9 Rule Execution Data</h3>
          <p>
            Rule name, trigger events, conditions evaluated, actions taken, execution timing, success/failure status, shadow mode statistics (simulated vs. actual), and creator/updater user IDs. Webhook secrets and HMAC signing keys used in rule actions are encrypted with AES-256-GCM.
          </p>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">1.10 PR Health Findings</h3>
          <p>
            Automated findings from PR analysis including severity, category, description, file path, line numbers, and suggested fixes.
          </p>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">1.11 Webhook Delivery Data</h3>
          <p>
            Incoming webhook headers, request body, source IP address, delivery timestamps, and response status codes.
          </p>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">1.12 Policy Evaluation Data</h3>
          <p>
            Repository name, pull request reference, commit SHA, pass/fail result, enforcement level (block, warn, notify), specific violations detected, and any override decisions with justifications.
          </p>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">1.13 Approval Workflow Data</h3>
          <p>
            Requester identity, action type, rule snapshot at time of request, requester notes, approver/denier responses, and resolution timestamps.
          </p>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">1.14 Notification Data</h3>
          <p>
            Notification category, title, body, read/unread status, delivery channel (in-app, email), and email delivery metadata (sent timestamp, open tracking, bounce status).
          </p>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">1.15 Audit Event Data</h3>
          <p>
            Actor identity, action performed, resource type and ID, metadata (IP address, user agent), and timestamp. Audit events are immutable once created.
          </p>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">1.16 Usage Analytics</h3>
          <p>
            Page views and performance metrics collected via Vercel Speed Insights. This data contains no personally identifiable information and uses no cookies.
          </p>
        </LegalSection>

        {/* Section 2: How We Store Your Data */}
        <LegalSection
          id="how-we-store"
          number="2"
          title="How We Store Your Data"
        >
          <ul className="list-disc pl-5 space-y-3">
            <li>
              <strong>Database:</strong> PostgreSQL hosted on Railway (US-based infrastructure). All data is tenant-isolated; every query is scoped to your organization.
            </li>
            <li>
              <strong>Job Queue:</strong> Redis (via BullMQ) for asynchronous task processing. Job payloads are transient and cleared after execution.
            </li>
            <li>
              <strong>Encryption at rest:</strong> All sensitive credentials are encrypted using AES-256-GCM with per-organization keys.
            </li>
            <li>
              <strong>Encryption in transit:</strong> All connections use TLS 1.2+. No data is transmitted in plaintext.
            </li>
            <li>
              <strong>Password hashing:</strong> bcrypt with a cost factor of 12.
            </li>
            <li>
              <strong>Sessions:</strong> JWT-based authentication tokens with 24-hour expiry, stored as HTTP-only secure cookies with SameSite=Lax.
            </li>
          </ul>
        </LegalSection>

        {/* Section 3: Data Retention */}
        <LegalSection
          id="data-retention"
          number="3"
          title="Data Retention"
        >
          <ul className="list-disc pl-5 space-y-3">
            <li>
              <strong>Execution logs:</strong> 30 days on Free plan, 90 days on paid plans.
            </li>
            <li>
              <strong>PR health findings:</strong> Retained for the lifetime of your account.
            </li>
            <li>
              <strong>Audit events:</strong> Retained for the lifetime of your account.
            </li>
            <li>
              <strong>Rules and configurations:</strong> Retained for the lifetime of your account.
            </li>
            <li>
              <strong>Webhook delivery data:</strong> Retained for the lifetime of your account.
            </li>
            <li>
              <strong>Email engagement data:</strong> Retained for analytics purposes (open rates, bounce rates) to improve delivery reliability.
            </li>
          </ul>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">After Account Deletion</h3>
          <p>
            Upon account deletion request, all data is removed from production systems within 30 days. Backups may retain data for up to 90 days after deletion, after which it is permanently purged.
          </p>
        </LegalSection>

        {/* Section 4: How We Use Your Data */}
        <LegalSection
          id="how-we-use"
          number="4"
          title="How We Use Your Data"
        >
          <p>We use your data exclusively to:</p>
          <ul className="list-disc pl-5 space-y-2 mt-3">
            <li>Execute automation rules you configure</li>
            <li>Display dashboards, analytics, and rule execution history</li>
            <li>Send notifications (in-app and email) based on your preferences</li>
            <li>Process payments via Stripe</li>
            <li>Monitor system health and performance</li>
            <li>Prevent abuse and enforce rate limits</li>
          </ul>

          <p className="mt-4">
            <strong>We do NOT use your data for:</strong>
          </p>
          <ul className="list-disc pl-5 space-y-2 mt-2">
            <li>Advertising or ad targeting</li>
            <li>Training AI/ML models</li>
            <li>Any purpose beyond operating and improving TinyOps</li>
          </ul>
        </LegalSection>

        {/* Section 5: Third-Party Services (Subprocessors) */}
        <LegalSection
          id="subprocessors"
          number="5"
          title="Third-Party Services (Subprocessors)"
        >
          <p>
            We share data only with the following services required to operate TinyOps:
          </p>

          <div className="overflow-x-auto mt-4">
            <table className="w-full text-body-sm border-collapse">
              <thead>
                <tr className="border-b border-line-subtle">
                  <th className="text-left py-3 pr-4 font-semibold text-text-primary">Service</th>
                  <th className="text-left py-3 pr-4 font-semibold text-text-primary">Purpose</th>
                  <th className="text-left py-3 font-semibold text-text-primary">Data Shared</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-subtle">
                <tr>
                  <td className="py-3 pr-4 font-medium text-text-primary">Railway</td>
                  <td className="py-3 pr-4">Database hosting</td>
                  <td className="py-3">All application data</td>
                </tr>
                <tr>
                  <td className="py-3 pr-4 font-medium text-text-primary">Vercel</td>
                  <td className="py-3 pr-4">Frontend hosting, analytics</td>
                  <td className="py-3">Page views (no PII)</td>
                </tr>
                <tr>
                  <td className="py-3 pr-4 font-medium text-text-primary">Resend</td>
                  <td className="py-3 pr-4">Transactional email</td>
                  <td className="py-3">Recipient email addresses</td>
                </tr>
                <tr>
                  <td className="py-3 pr-4 font-medium text-text-primary">Stripe</td>
                  <td className="py-3 pr-4">Payment processing</td>
                  <td className="py-3">Billing data</td>
                </tr>
                <tr>
                  <td className="py-3 pr-4 font-medium text-text-primary">GitHub</td>
                  <td className="py-3 pr-4">OAuth authentication</td>
                  <td className="py-3">OAuth tokens</td>
                </tr>
                <tr>
                  <td className="py-3 pr-4 font-medium text-text-primary">Redis (BullMQ)</td>
                  <td className="py-3 pr-4">Job queue</td>
                  <td className="py-3">Execution payloads (transient)</td>
                </tr>
              </tbody>
            </table>
          </div>

          <p className="mt-4">
            <strong>We do not sell your data.</strong> Your data is never shared with third parties for their own marketing or commercial purposes.
          </p>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">Subprocessor Changes</h3>
          <p>
            We will notify you via email at least 30 days before adding a new subprocessor. Enterprise customers with a DPA may negotiate custom subprocessor change rights.
          </p>
        </LegalSection>

        {/* Section 6: Cookies */}
        <LegalSection
          id="cookies"
          number="6"
          title="Cookies"
        >
          <p>
            TinyOps uses a <strong>single session cookie</strong> for authentication, managed by NextAuth:
          </p>
          <ul className="list-disc pl-5 space-y-2 mt-3">
            <li><strong>Type:</strong> HTTP-only, Secure</li>
            <li><strong>SameSite:</strong> Lax</li>
            <li><strong>Expiry:</strong> 24 hours</li>
            <li><strong>Purpose:</strong> Session authentication only</li>
          </ul>

          <p className="mt-4">
            We do not use tracking cookies, advertising cookies, or any third-party cookie services. Vercel Speed Insights, which we use for performance monitoring, operates without cookies.
          </p>
        </LegalSection>

        {/* Section 7: Your Rights */}
        <LegalSection
          id="your-rights"
          number="7"
          title="Your Rights"
        >
          <h3 className="text-body font-semibold text-text-primary mt-2 mb-2">GDPR Rights (EU/EEA Residents)</h3>
          <p>Under the General Data Protection Regulation, you have the right to:</p>
          <ul className="list-disc pl-5 space-y-2 mt-2">
            <li><strong>Access:</strong> Request a copy of all personal data we hold about you</li>
            <li><strong>Rectification:</strong> Correct inaccurate personal data</li>
            <li><strong>Erasure:</strong> Request deletion of your personal data (&ldquo;right to be forgotten&rdquo;)</li>
            <li><strong>Restrict processing:</strong> Limit how we use your data</li>
            <li><strong>Data portability:</strong> Receive your data in a structured, machine-readable format</li>
            <li><strong>Object:</strong> Object to processing based on legitimate interests</li>
            <li><strong>Automated decision-making:</strong> Not be subject to decisions based solely on automated processing (see Section 14)</li>
            <li><strong>Lodge a complaint:</strong> File a complaint with your local supervisory authority</li>
          </ul>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">CCPA Rights (California Residents)</h3>
          <p>Under the California Consumer Privacy Act, you have the right to:</p>
          <ul className="list-disc pl-5 space-y-2 mt-2">
            <li><strong>Know:</strong> What personal information we collect, use, disclose, and sell</li>
            <li><strong>Delete:</strong> Request deletion of personal information we collected from you</li>
            <li><strong>Opt-out:</strong> Opt out of the sale of personal information (we do not sell data)</li>
            <li><strong>Non-discrimination:</strong> Not be discriminated against for exercising your rights</li>
          </ul>
          <p className="mt-2">
            You may designate an authorized agent to make requests on your behalf. We may require identity verification before fulfilling requests.
          </p>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">User Controls</h3>
          <p>Within TinyOps, you can directly:</p>
          <ul className="list-disc pl-5 space-y-2 mt-2">
            <li>Manage notification preferences (email, in-app, per-category)</li>
            <li>Connect and disconnect integrations at any time</li>
            <li>Create, modify, enable, disable, or delete rules</li>
          </ul>

          <p className="mt-4">
            To exercise any of these rights, contact us at <a href="mailto:hello@tinyops.cc">hello@tinyops.cc</a>. We respond within 30 days for GDPR requests and 45 days for CCPA requests.
          </p>
        </LegalSection>

        {/* Section 8: Legal Basis for Processing (GDPR) */}
        <LegalSection
          id="legal-basis"
          number="8"
          title="Legal Basis for Processing (GDPR)"
        >
          <p>We process your personal data under the following legal bases:</p>
          <ul className="list-disc pl-5 space-y-3 mt-3">
            <li>
              <strong>Contract performance (Art. 6(1)(b)):</strong> Processing necessary to provide TinyOps services as described in our Terms of Service. This covers account management, rule execution, notifications, and integration functionality.
            </li>
            <li>
              <strong>Legitimate interest (Art. 6(1)(f)):</strong> Processing necessary for security monitoring, fraud prevention, service improvement, and usage analytics. We balance our interests against your rights and freedoms.
            </li>
            <li>
              <strong>Consent (Art. 6(1)(a)):</strong> Where required, we obtain your explicit consent before processing. You may withdraw consent at any time without affecting the lawfulness of prior processing.
            </li>
          </ul>
        </LegalSection>

        {/* Section 9: International Data Transfers */}
        <LegalSection
          id="international-transfers"
          number="9"
          title="International Data Transfers"
        >
          <p>
            TinyOps infrastructure is hosted in the <strong>United States</strong>. If you access TinyOps from outside the US, your data will be transferred to and processed in the US.
          </p>
          <p className="mt-3">
            For transfers from the EU/EEA, we rely on Standard Contractual Clauses (SCCs) as approved by the European Commission to ensure adequate data protection.
          </p>
          <p className="mt-3">
            If you have questions about our transfer mechanisms or need documentation for compliance purposes, contact us at <a href="mailto:hello@tinyops.cc">hello@tinyops.cc</a>.
          </p>
        </LegalSection>

        {/* Section 10: Security Practices */}
        <LegalSection
          id="security-practices"
          number="10"
          title="Security Practices"
        >
          <p>We implement the following security measures to protect your data:</p>
          <ul className="list-disc pl-5 space-y-2 mt-3">
            <li><strong>Encryption at rest:</strong> AES-256-GCM for all credentials and sensitive data</li>
            <li><strong>Encryption in transit:</strong> TLS 1.2+ on all connections</li>
            <li><strong>Password hashing:</strong> bcrypt with cost factor 12</li>
            <li><strong>Tenant isolation:</strong> All queries scoped by organization ID</li>
            <li><strong>Session security:</strong> JWT tokens with 24-hour expiry, HTTP-only cookies</li>
            <li><strong>Audit logging:</strong> All administrative actions are logged immutably</li>
            <li><strong>Email suppression:</strong> Automated bounce and complaint handling</li>
            <li><strong>Security assessments:</strong> Periodic internal security reviews</li>
            <li><strong>SOC 2 alignment:</strong> Controls aligned with SOC 2 Type II principles</li>
          </ul>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">Breach Notification</h3>
          <p>
            In the event of a data breach affecting your personal data, we will notify affected users within <strong>72 hours</strong> of becoming aware of the breach, in accordance with GDPR Article 33.
          </p>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">Responsible Disclosure</h3>
          <p>
            If you discover a security vulnerability, please report it to <a href="mailto:hello@tinyops.cc?subject=Security%20Vulnerability%20Report">hello@tinyops.cc</a>. We acknowledge reports within 48 hours and will work with you to resolve the issue.
          </p>

          <h3 className="text-body font-semibold text-text-primary mt-6 mb-2">Status Page</h3>
          <p>
            System status and incident history are available on our status page. We communicate proactively during service disruptions.
          </p>
        </LegalSection>

        {/* Section 11: Data Processing Agreement (DPA) */}
        <LegalSection
          id="dpa"
          number="11"
          title="Data Processing Agreement (DPA)"
        >
          <p>
            Enterprise customers who require a Data Processing Agreement can request one by contacting <a href="mailto:hello@tinyops.cc">hello@tinyops.cc</a>. We are happy to work with your legal team to execute a DPA that meets your compliance requirements.
          </p>
          <p className="mt-3">
            Enterprise DPA customers receive additional rights including audit rights (with reasonable notice), custom data retention periods, and subprocessor change approval workflows.
          </p>
        </LegalSection>

        {/* Section 12: What Happens When You Disconnect */}
        <LegalSection
          id="disconnect"
          number="12"
          title="What Happens When You Disconnect"
        >
          <p>When you disconnect an integration (GitHub, Vercel, Slack, Supabase):</p>
          <ul className="list-disc pl-5 space-y-2 mt-3">
            <li>We <strong>immediately stop</strong> collecting new data from that service</li>
            <li>Integration credentials (tokens, API keys) are <strong>deleted immediately</strong></li>
            <li>Previously collected data (execution logs, findings) is retained per our standard retention policy</li>
            <li>Rules targeting that integration are automatically disabled</li>
          </ul>
          <p className="mt-3">
            To request deletion of all previously collected data from a disconnected integration, contact us at <a href="mailto:hello@tinyops.cc">hello@tinyops.cc</a>.
          </p>
        </LegalSection>

        {/* Section 13: Children's Privacy */}
        <LegalSection
          id="children"
          number="13"
          title="Children's Privacy"
        >
          <p>
            TinyOps is not directed at children under the age of 13. We do not knowingly collect personal information from children under 13. If we become aware that we have inadvertently collected such information, we will take steps to delete it promptly.
          </p>
          <p className="mt-3">
            If you believe a child under 13 has provided us with personal information, please contact us at <a href="mailto:hello@tinyops.cc">hello@tinyops.cc</a>.
          </p>
        </LegalSection>

        {/* Section 14: Automated Decision-Making */}
        <LegalSection
          id="automated-decisions"
          number="14"
          title="Automated Decision-Making"
        >
          <p>
            TinyOps includes an automation rules engine that executes actions based on triggers and conditions. It is important to understand:
          </p>
          <ul className="list-disc pl-5 space-y-2 mt-3">
            <li>The rules engine executes <strong>your configured rules</strong> only. We do not make autonomous decisions about your repositories or infrastructure.</li>
            <li>You have <strong>full control</strong> over every rule: create, modify, disable, or delete at any time.</li>
            <li>Rules can be placed in <strong>shadow mode</strong> to simulate execution without taking action.</li>
            <li><strong>Approval workflows</strong> allow you to require human review before sensitive actions are executed.</li>
          </ul>
          <p className="mt-3">
            No decisions with legal or similarly significant effects are made solely by automated processing without human oversight.
          </p>
        </LegalSection>

        {/* Section 15: Changes to This Policy */}
        <LegalSection
          id="changes"
          number="15"
          title="Changes to This Policy"
        >
          <p>
            We may update this Privacy Policy as our practices or legal requirements evolve.
          </p>
          <ul className="list-disc pl-5 space-y-2 mt-3">
            <li><strong>Material changes:</strong> We will notify you via email at least 30 days before they take effect.</li>
            <li><strong>What Changed summary:</strong> Every update includes a clear summary of what changed and why.</li>
            <li><strong>Previous versions:</strong> Available on our GitHub repository or by request.</li>
          </ul>
          <p className="mt-3">
            Continued use of TinyOps after the effective date of changes constitutes acceptance of the updated policy.
          </p>
        </LegalSection>

        {/* Section 16: Privacy FAQ */}
        <LegalSection
          id="faq"
          number="16"
          title="Privacy FAQ"
        >
          <div className="space-y-3">
            <details className="group rounded-lg border border-line-subtle">
              <summary className="cursor-pointer select-none px-4 py-3 font-medium text-text-primary hover:bg-bg-surface/50 transition-colors rounded-lg">
                Can TinyOps read my source code?
              </summary>
              <div className="px-4 pb-4 text-text-secondary">
                <p>
                  No. TinyOps accesses repository metadata (names, branches, PR titles, labels) and workflow/deployment data. We do not clone repositories or read file contents. The GitHub token scopes we request do not include code read access beyond what is needed for commit status and PR metadata.
                </p>
              </div>
            </details>

            <details className="group rounded-lg border border-line-subtle">
              <summary className="cursor-pointer select-none px-4 py-3 font-medium text-text-primary hover:bg-bg-surface/50 transition-colors rounded-lg">
                What happens if I revoke my GitHub token?
              </summary>
              <div className="px-4 pb-4 text-text-secondary">
                <p>
                  TinyOps will immediately lose access to your GitHub data. Rules targeting GitHub will fail gracefully and be automatically paused. You can re-authenticate at any time to restore functionality.
                </p>
              </div>
            </details>

            <details className="group rounded-lg border border-line-subtle">
              <summary className="cursor-pointer select-none px-4 py-3 font-medium text-text-primary hover:bg-bg-surface/50 transition-colors rounded-lg">
                Who can see my organization&apos;s data?
              </summary>
              <div className="px-4 pb-4 text-text-secondary">
                <p>
                  Only members of your organization can view your data. All data access is tenant-isolated. TinyOps engineering staff can access data only for support purposes with your explicit permission or to resolve security incidents.
                </p>
              </div>
            </details>

            <details className="group rounded-lg border border-line-subtle">
              <summary className="cursor-pointer select-none px-4 py-3 font-medium text-text-primary hover:bg-bg-surface/50 transition-colors rounded-lg">
                What happens in case of a data breach?
              </summary>
              <div className="px-4 pb-4 text-text-secondary">
                <p>
                  We will notify affected users within 72 hours via email, describing the nature of the breach, what data was affected, and what steps we are taking. We will also notify relevant supervisory authorities where required by law.
                </p>
              </div>
            </details>

            <details className="group rounded-lg border border-line-subtle">
              <summary className="cursor-pointer select-none px-4 py-3 font-medium text-text-primary hover:bg-bg-surface/50 transition-colors rounded-lg">
                Can I export all my data?
              </summary>
              <div className="px-4 pb-4 text-text-secondary">
                <p>
                  Yes. You can request a full data export by emailing <a href="mailto:hello@tinyops.cc">hello@tinyops.cc</a>. We will provide your data in a structured, machine-readable format (JSON) within 30 days.
                </p>
              </div>
            </details>
          </div>
        </LegalSection>

        {/* Section 17: Contact */}
        <LegalSection
          id="contact"
          number="17"
          title="Contact"
        >
          <p>
            For privacy-related questions, data requests, or concerns:
          </p>
          <ul className="list-disc pl-5 space-y-2 mt-3">
            <li><strong>Email:</strong> <a href="mailto:hello@tinyops.cc">hello@tinyops.cc</a></li>
            <li><strong>Security issues:</strong> <a href="mailto:hello@tinyops.cc?subject=Security%20Vulnerability%20Report">hello@tinyops.cc</a> (subject: Security Vulnerability Report)</li>
            <li><strong>Response time:</strong> Within 30 days</li>
          </ul>
          <p className="mt-4">
            As a small team, we are not required to appoint a Data Protection Officer under GDPR Article 37 (organization size threshold). However, we take our privacy obligations seriously and will address every inquiry personally.
          </p>
        </LegalSection>
      </LegalLayout>

      <LegalNav />
    </LegalPageShell>
  );
}
