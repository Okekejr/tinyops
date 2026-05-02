'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { FileText, Menu, X, Github } from 'lucide-react';
import { useScrollSpy } from '@/hooks/use-scroll-spy';
import { LegalLayout } from '@/components/legal/legal-layout';
import { LegalSection } from '@/components/legal/legal-section';
import { SummaryCard } from '@/components/legal/summary-card';
import { LegalNav } from '@/components/legal/legal-nav';
import { SectionErrorBoundary } from '@/components/ui/section-error-boundary';
import { Logo } from '@/components/brand/logo';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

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

const navLinks = [
  { href: '/#features', label: 'Features' },
  { href: '/pricing', label: 'Pricing' },
  { href: 'https://docs.tinyops.cc', label: 'Docs' },
];

const footerLinks = {
  Product: [
    { label: 'Features', href: '/#features' },
    { label: 'Pricing', href: '/pricing' },
    { label: 'How It Works', href: '/#how-it-works' },
    { label: 'Documentation', href: 'https://docs.tinyops.cc' },
  ],
  Company: [
    { label: 'Terms', href: '/terms' },
    { label: 'Privacy', href: '/privacy' },
  ],
};

/* ============================== COMPONENT ============================== */

export function TermsContent() {
  const activeSection = useScrollSpy(sectionIds);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const prefersReducedMotion = useReducedMotion();
  const menuRef = useRef<HTMLElement>(null);
  const hamburgerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    document.body.style.overflow = 'hidden';
    const closeBtn = menuRef.current?.querySelector<HTMLButtonElement>(
      '[aria-label="Close menu"]',
    );
    closeBtn?.focus();
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
        return;
      }
      if (e.key === 'Tab' && menuRef.current) {
        const focusable = menuRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input, [tabindex]:not([tabindex="-1"])',
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', handler);
      hamburgerRef.current?.focus();
    };
  }, [mobileMenuOpen]);

  useEffect(() => {
    const handler = () => setScrolled(window.scrollY > 20);
    window.addEventListener('scroll', handler, { passive: true });
    return () => window.removeEventListener('scroll', handler);
  }, []);

  return (
    <main className="min-h-screen bg-surface-primary">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-[100] focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-surface-primary"
      >
        Skip to main content
      </a>

      {/* ============================== NAV ============================== */}
      <nav className="fixed top-0 inset-x-0 z-50 pt-3 px-4 md:px-6">
        <div
          className={cn(
            'max-w-4xl mx-auto flex items-center justify-between h-14 px-5 rounded-2xl border backdrop-blur-md transition-all duration-300',
            scrolled
              ? 'border-edge/60 bg-surface-primary/70 shadow-lg shadow-black/10'
              : 'border-edge/20 bg-surface-primary/30',
          )}
        >
          <Link href="/">
            <Logo size="sm" />
          </Link>
          <div className="hidden md:flex items-center gap-1">
            {navLinks.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="px-3 py-1.5 rounded-md text-sm text-content-tertiary hover:text-content-primary hover:bg-surface-secondary/50 transition-all"
              >
                {link.label}
              </Link>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <Link
              href="/login"
              className="hidden md:block text-sm text-content-secondary hover:text-content-primary transition-colors"
            >
              Log In
            </Link>
            <Link href="/signup" className="hidden md:block">
              <Button size="sm" className="shadow-sm shadow-accent/10">
                Get Started
              </Button>
            </Link>
            <button
              ref={hamburgerRef}
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden flex h-9 w-9 items-center justify-center rounded-md hover:bg-surface-tertiary transition-colors"
              aria-label="Open navigation menu"
              aria-expanded={mobileMenuOpen}
            >
              <Menu className="h-4 w-4 text-content-primary" />
            </button>
          </div>
        </div>
      </nav>

      <AnimatePresence>
        {mobileMenuOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="fixed inset-0 bg-surface-primary/60 backdrop-blur-sm z-50 md:hidden"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <motion.nav
              ref={menuRef}
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={
                prefersReducedMotion
                  ? { duration: 0 }
                  : { type: 'spring', stiffness: 300, damping: 30 }
              }
              className="fixed top-0 right-0 bottom-0 w-72 bg-surface-primary border-l border-edge z-50 p-6 flex flex-col md:hidden"
              aria-label="Mobile navigation"
            >
              <div className="flex items-center justify-between mb-8">
                <Logo size="xs" />
                <button
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-surface-tertiary"
                  aria-label="Close menu"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex flex-col gap-1 flex-1">
                {navLinks.map((link) => (
                  <Link
                    key={link.href}
                    href={link.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center h-12 px-3 rounded-lg text-sm text-content-secondary hover:text-content-primary hover:bg-surface-secondary transition-colors"
                  >
                    {link.label}
                  </Link>
                ))}
              </div>
              <div className="flex flex-col gap-3 pt-6 border-t border-edge">
                <Link href="/login">
                  <Button variant="ghost" className="w-full">
                    Log In
                  </Button>
                </Link>
                <Link href="/signup">
                  <Button className="w-full">Get Started</Button>
                </Link>
              </div>
            </motion.nav>
          </>
        )}
      </AnimatePresence>

      {/* ============================== CONTENT ============================== */}
      <div id="content">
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
      </div>

      {/* ============================== FOOTER ============================== */}
      <footer className="border-t border-edge/30 py-16 px-6">
        <div className="max-w-6xl mx-auto">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-10 mb-12">
            <div className="md:col-span-2">
              <Logo size="sm" className="mb-4" />
              <p className="text-xs text-content-tertiary max-w-xs leading-relaxed">
                Policy enforcement and automation for engineering teams. Define trigger
                &rarr; condition &rarr; action rules across your dev stack.
              </p>
            </div>
            {Object.entries(footerLinks).map(([title, links]) => (
              <div key={title}>
                <h4 className="text-xs font-semibold text-content-primary mb-3">
                  {title}
                </h4>
                <ul className="space-y-2">
                  {links.map((link) => (
                    <li key={link.label}>
                      <Link
                        href={link.href}
                        className="text-xs text-content-tertiary hover:text-content-secondary transition-colors"
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <div className="flex flex-col md:flex-row items-center justify-between gap-4 pt-8 border-t border-edge/30">
            <div className="flex items-center gap-4 text-2xs text-content-tertiary">
              <div className="flex items-center gap-1.5">
                <span className="flex h-2 w-2 rounded-full bg-accent" />
                <span>Operational</span>
              </div>
              <span>&copy; 2026 TinyOps</span>
            </div>
            <a
              href="https://github.com/Okekejr/tinyops"
              target="_blank"
              rel="noopener noreferrer"
              className="text-content-tertiary hover:text-content-secondary transition-colors"
            >
              <Github className="h-4 w-4" />
              <span className="sr-only">GitHub</span>
            </a>
          </div>
        </div>
      </footer>
    </main>
  );
}
