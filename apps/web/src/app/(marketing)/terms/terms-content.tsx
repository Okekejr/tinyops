'use client';

import Link from 'next/link';
import { FileText } from 'lucide-react';
import { useScrollSpy } from '@/hooks/use-scroll-spy';
import { LegalLayout } from '@/components/legal/legal-layout';
import { LegalSection } from '@/components/legal/legal-section';
import { SummaryCard } from '@/components/legal/summary-card';
import { LegalNav } from '@/components/legal/legal-nav';
import { SectionErrorBoundary } from '@/components/ui/section-error-boundary';
import { LegalPageShell } from '@/components/legal/legal-page-shell';

/* ============================== DATA ============================== */

const sections = [
  { id: 'service-description', title: 'Service Description' },
  { id: 'beta-status', title: 'Beta Status and Service Level' },
  { id: 'account-registration', title: 'Account Registration and Security' },
  { id: 'authentication-access', title: 'Authentication and Integration Access' },
  { id: 'acceptable-use', title: 'Acceptable Use' },
  { id: 'data-handling', title: 'Data Handling and Security' },
  { id: 'intellectual-property', title: 'Intellectual Property' },
  { id: 'payment-billing', title: 'Payment and Billing' },
  { id: 'limitation-liability', title: 'Limitation of Liability' },
  { id: 'indemnification', title: 'Indemnification' },
  { id: 'account-termination', title: 'Account Termination' },
  { id: 'service-modifications', title: 'Service Modifications' },
  { id: 'third-party-services', title: 'Third-Party Services' },
  { id: 'dispute-resolution', title: 'Dispute Resolution' },
  { id: 'general-provisions', title: 'General Provisions' },
  { id: 'contact', title: 'Contact' },
];

const sectionIds = sections.map((s) => s.id);


/* ============================== COMPONENT ============================== */

export function TermsContent() {
  const activeSection = useScrollSpy(sectionIds);

  return (
    <LegalPageShell>
      <SectionErrorBoundary fallbackMessage="Failed to load terms of service content.">
        <LegalLayout
            title="Terms of Service"
            lastUpdated="May 2026"
            effectiveDate="May 2026"
            sections={sections}
            activeSection={activeSection}
            summaryItems={[
              'TinyOps is currently in beta with evolving features',
              'You own your data and rule configurations',
              "You're responsible for testing rules before production use",
              'You can delete your account and data at any time',
            ]}
            summaryIcon={<FileText className="w-5 h-5 text-accent" />}
            crossLink={{ href: '/privacy', label: 'Privacy Policy' }}
          >
            {/* Summary Card */}
            <SummaryCard
              icon={FileText}
              title="Key Points"
              items={[
                'TinyOps is currently in beta with evolving features',
                'You own your data and rule configurations',
                "You're responsible for testing rules before production use",
                'You can delete your account and data at any time',
              ]}
              disclaimer="This summary is provided for convenience only. The full terms below are legally binding."
              className="mb-8"
            />

            {/* Section 1: Service Description */}
            <LegalSection
              id="service-description"
              number="1"
              title="Service Description"
            >
              <p>
                TinyOps is a policy enforcement platform designed for engineering teams.
                The platform enables you to define trigger-condition-action rules that
                operate across your development stack, including GitHub, Vercel, Supabase,
                Slack, and Email integrations.
              </p>
              <p>
                Through these rules, TinyOps allows you to monitor your infrastructure,
                enforce team policies, and send automated notifications based on events
                in your connected services.
              </p>
              <p>
                Write actions (such as PR comments, commit statuses, or redeployments)
                are performed <strong>only</strong> when you explicitly configure them in
                your rule definitions. TinyOps will never take write actions on your
                behalf without explicit configuration.
              </p>
            </LegalSection>

            {/* Section 2: Beta Status and Service Level */}
            <LegalSection
              id="beta-status"
              number="2"
              title="Beta Status and Service Level"
            >
              <p>
                TinyOps is currently in beta. During this period, there is no uptime
                service level agreement (SLA). The service may experience downtime,
                interruptions, or degraded performance without prior notice.
              </p>
              <p>
                Features, functionality, and the user interface may change substantially
                as we develop the platform. Data retention policies may also change, and
                we will provide reasonable notice before any such changes take effect.
              </p>
              <p>
                Use of TinyOps in production environments is at your own risk. Should we
                decide to discontinue the service, we will provide reasonable notice to
                allow you to export your data and transition to alternative solutions.
              </p>
            </LegalSection>

            {/* Section 3: Account Registration and Security */}
            <LegalSection
              id="account-registration"
              number="3"
              title="Account Registration and Security"
            >
              <p>
                You must provide accurate and complete information when creating your
                account. You are responsible for maintaining the confidentiality and
                security of your account credentials.
              </p>
              <p>
                You agree to notify TinyOps immediately of any unauthorized access to
                or use of your account. Each individual may maintain only one account.
              </p>
              <p>
                We reserve the right to suspend or terminate accounts that exhibit
                suspicious activity, contain fraudulent information, or violate these
                terms.
              </p>
            </LegalSection>

            {/* Section 4: Authentication and Integration Access */}
            <LegalSection
              id="authentication-access"
              number="4"
              title="Authentication and Integration Access"
            >
              <p>
                When you authenticate via GitHub OAuth, TinyOps requests access to your
                repositories within the scope you authorize. Token-based integrations
                (Vercel, Supabase, Slack) operate with user-controlled scopes that you
                define during setup.
              </p>
              <p>
                TinyOps accesses your connected services only for the purpose of
                executing the rules you have configured. Write actions (such as posting
                PR comments or setting commit statuses) are performed only when you have
                explicitly configured rules to do so.
              </p>
              <p>
                You may disconnect any integration at any time through your account
                settings. Upon disconnection, TinyOps will immediately cease accessing
                that service on your behalf.
              </p>
            </LegalSection>

            {/* Section 5: Acceptable Use */}
            <LegalSection
              id="acceptable-use"
              number="5"
              title="Acceptable Use"
            >
              <p>
                You agree to use TinyOps only for lawful purposes and in compliance with
                these terms. You must not:
              </p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>Violate any applicable local, state, national, or international law or regulation</li>
                <li>Send spam or unsolicited communications through TinyOps integrations</li>
                <li>Attempt to access data belonging to other users or organizations</li>
                <li>Interfere with or disrupt the service or its infrastructure</li>
                <li>Reverse engineer, decompile, or disassemble any part of the platform</li>
                <li>Use TinyOps for competitive analysis or to build a competing product</li>
                <li>Exceed published rate limits or attempt to circumvent usage restrictions</li>
                <li>Bypass or attempt to bypass security measures</li>
                <li>Configure rules that violate the terms of service of connected third-party platforms</li>
              </ul>
            </LegalSection>

            {/* Section 6: Data Handling and Security */}
            <LegalSection
              id="data-handling"
              number="6"
              title="Data Handling and Security"
            >
              <p>
                All integration credentials and sensitive data are encrypted at rest
                using AES-256-GCM encryption. We enforce strict tenant isolation,
                ensuring that your data is never accessible to other users or
                organizations.
              </p>
              <p>
                For comprehensive details on what data we collect, how we store it, and
                how we process it, please refer to our{' '}
                <Link href="/privacy" className="text-accent underline decoration-accent/40 hover:decoration-accent underline-offset-2 transition-colors">
                  Privacy Policy
                </Link>
                .
              </p>
              <p>
                You are responsible for the data you connect to TinyOps through your
                integrations, including ensuring you have appropriate authorization to
                access and process that data through automated rules.
              </p>
            </LegalSection>

            {/* Section 7: Intellectual Property */}
            <LegalSection
              id="intellectual-property"
              number="7"
              title="Intellectual Property"
            >
              <p>
                The TinyOps platform, including its software, design, documentation, and
                brand assets, is owned by TinyOps and protected by intellectual property
                laws.
              </p>
              <p>
                <strong>Your data:</strong> You retain all rights to the data you upload
                or connect to TinyOps. We claim no ownership over your data.
              </p>
              <p>
                <strong>Rule configurations:</strong> You own the rule configurations you
                create within TinyOps. These are your intellectual property.
              </p>
              <p>
                <strong>Feedback:</strong> If you provide feedback, suggestions, or ideas
                about the service, we may use them without obligation to you.
              </p>
              <p>
                No license is granted to you beyond what is necessary for your use of the
                service as described in these terms.
              </p>
            </LegalSection>

            {/* Section 8: Payment and Billing */}
            <LegalSection
              id="payment-billing"
              number="8"
              title="Payment and Billing"
            >
              <p>
                TinyOps offers a free tier with limited functionality. Paid plans are
                available on monthly or annual billing cycles, processed through Stripe.
              </p>
              <p>
                Prices may change with at least 30 days advance notice. Existing billing
                cycles will not be affected until their next renewal date.
              </p>
              <p>
                In the event of a failed payment, we will retry the charge and notify you.
                If payment cannot be collected after reasonable attempts, your account may
                be downgraded to the free tier.
              </p>
              <p>
                Partial refunds are not provided unless required by applicable law. If you
                exceed the limits of your plan, we will throttle service or prompt you to
                upgrade. We will never silently fail or drop rule executions without
                notification.
              </p>
            </LegalSection>

            {/* Section 9: Limitation of Liability */}
            <LegalSection
              id="limitation-liability"
              number="9"
              title="Limitation of Liability"
            >
              <p>
                TinyOps is provided &quot;as is&quot; and &quot;as available&quot; without
                warranties of any kind, whether express or implied, including but not
                limited to implied warranties of merchantability, fitness for a particular
                purpose, and non-infringement.
              </p>
              <p>
                TinyOps shall not be liable for any indirect, incidental, special,
                consequential, or punitive damages, including but not limited to loss of
                profits, data, or business opportunities, regardless of the cause of
                action.
              </p>
              <p>
                We are not responsible for damages resulting from actions taken by rules
                you have configured, outages or changes to third-party services, or any
                consequences of using TinyOps in production environments.
              </p>
              <p>
                In no event shall our total liability exceed the amount you have paid to
                TinyOps in the twelve (12) months preceding the claim. You are
                responsible for thoroughly testing rules before deploying them in
                production environments.
              </p>
            </LegalSection>

            {/* Section 10: Indemnification */}
            <LegalSection
              id="indemnification"
              number="10"
              title="Indemnification"
            >
              <p>
                You agree to indemnify, defend, and hold harmless TinyOps, its officers,
                directors, employees, and agents from and against any claims, liabilities,
                damages, losses, and expenses (including reasonable legal fees) arising
                out of or related to:
              </p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>Your use of the service</li>
                <li>Rules you configure and their resulting actions</li>
                <li>Your violation of these terms</li>
                <li>Your violation of any rights of a third party</li>
              </ul>
            </LegalSection>

            {/* Section 11: Account Termination */}
            <LegalSection
              id="account-termination"
              number="11"
              title="Account Termination"
            >
              <p>
                <strong>By you:</strong> You may delete your account at any time via
                email or self-service (when available). Upon deletion, your data will be
                removed according to our data retention schedule.
              </p>
              <p>
                <strong>By TinyOps:</strong> We may terminate or suspend your account
                for any of the following reasons:
              </p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>Violation of these terms of service</li>
                <li>Non-payment of fees after reasonable notice</li>
                <li>Account inactivity exceeding 12 months</li>
                <li>Legal or regulatory requirements</li>
                <li>Service discontinuation</li>
              </ul>
              <p>
                We will provide reasonable notice before termination, except in cases of
                severe violations that pose immediate risk to the service or other users.
              </p>
              <p>
                Upon termination, your access to the service ceases immediately and your
                data will be deleted according to our retention schedule. You may request
                a data export prior to termination taking effect.
              </p>
            </LegalSection>

            {/* Section 12: Service Modifications */}
            <LegalSection
              id="service-modifications"
              number="12"
              title="Service Modifications"
            >
              <p>
                We may modify, update, or discontinue any aspect of the service at any
                time. For material changes that significantly affect your use of the
                platform, we will provide at least 30 days notice via email or in-app
                notification.
              </p>
              <p>
                Your continued use of TinyOps after modifications take effect constitutes
                acceptance of those changes. If you disagree with any modifications, your
                remedy is to terminate your account.
              </p>
            </LegalSection>

            {/* Section 13: Third-Party Services */}
            <LegalSection
              id="third-party-services"
              number="13"
              title="Third-Party Services"
            >
              <p>
                TinyOps integrates with third-party services including GitHub, Vercel,
                Supabase, and Slack. We are not responsible for the availability, uptime,
                or changes to these third-party platforms.
              </p>
              <p>
                Your use of connected third-party services is governed by their respective
                terms of service and privacy policies. If a third-party API changes or
                becomes unavailable, certain TinyOps features may be temporarily
                unavailable until we update our integration.
              </p>
            </LegalSection>

            {/* Section 14: Dispute Resolution */}
            <LegalSection
              id="dispute-resolution"
              number="14"
              title="Dispute Resolution"
            >
              <p>
                These terms are governed by the laws of the State of Delaware, United
                States, without regard to conflict of law principles.
              </p>
              <p>
                In the event of a dispute, both parties agree to first attempt good-faith
                negotiation for a period of thirty (30) days. If the dispute cannot be
                resolved through negotiation, it shall be submitted to binding arbitration
                administered by the American Arbitration Association (AAA).
              </p>
              <p>
                Claims eligible for small claims court may be brought there instead.
                You agree to waive any right to participate in a class action lawsuit or
                class-wide arbitration.
              </p>
              <p>
                For any disputes not subject to arbitration, the state and federal courts
                located in Delaware shall have exclusive venue and jurisdiction.
              </p>
            </LegalSection>

            {/* Section 15: General Provisions */}
            <LegalSection
              id="general-provisions"
              number="15"
              title="General Provisions"
            >
              <p>
                <strong>Entire agreement:</strong> These Terms of Service, together with
                our{' '}
                <Link href="/privacy" className="text-accent underline decoration-accent/40 hover:decoration-accent underline-offset-2 transition-colors">
                  Privacy Policy
                </Link>
                , constitute the entire agreement between you and TinyOps regarding your
                use of the service.
              </p>
              <p>
                <strong>Severability:</strong> If any provision of these terms is found to
                be unenforceable, the remaining provisions shall continue in full force and
                effect.
              </p>
              <p>
                <strong>Waiver:</strong> Our failure to enforce any provision of these
                terms shall not constitute a waiver of that provision or any other
                provision.
              </p>
              <p>
                <strong>Assignment:</strong> TinyOps may assign or transfer these terms
                without restriction. You may not assign your rights or obligations without
                our prior written consent.
              </p>
              <p>
                <strong>Force majeure:</strong> Neither party shall be liable for failure
                to perform due to events beyond reasonable control, including natural
                disasters, war, terrorism, or sustained infrastructure failures.
              </p>
              <p>
                <strong>Notices:</strong> We will send notices to the email address
                associated with your account. You are responsible for keeping your email
                address up to date.
              </p>
            </LegalSection>

            {/* Section 16: Contact */}
            <LegalSection
              id="contact"
              number="16"
              title="Contact"
            >
              <p>
                If you have questions about these terms, please contact us at{' '}
                <a
                  href="mailto:hello@tinyops.cc"
                  className="text-accent underline decoration-accent/40 hover:decoration-accent underline-offset-2 transition-colors"
                >
                  hello@tinyops.cc
                </a>
                . We aim to respond within 30 days.
              </p>
            </LegalSection>
          </LegalLayout>

          <LegalNav />
        </SectionErrorBoundary>
    </LegalPageShell>
  );
}
