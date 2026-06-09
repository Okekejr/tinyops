import { Metadata } from 'next';
import { MarketingNav } from '@/components/marketing/marketing-nav';
import { MarketingFooter } from '@/components/marketing/marketing-footer';
import { HeroSection } from '@/components/marketing/hero-section';
import { ScrollFeatures } from '@/components/marketing/scroll-features';
import { BeforeAfter } from '@/components/marketing/before-after';
import { HowItWorks } from '@/components/marketing/how-it-works';
import { BentoProtect } from '@/components/marketing/bento-protect';
import { SectionAutomate } from '@/components/marketing/section-automate';
import { BentoGovern } from '@/components/marketing/bento-govern';
import { OptimizeCards } from '@/components/marketing/optimize-cards';
import { IntegrationGrid } from '@/components/marketing/integration-grid';
import { SecuritySection } from '@/components/marketing/security-section';
import { LandingUpdates } from '@/components/marketing/landing-updates';
import { FaqSection } from '@/components/marketing/faq-section';
import { DemoVideo } from '@/components/marketing/demo-video';
import { CTABanner } from '@/components/marketing/cta-banner';

export const metadata: Metadata = {
  title: 'TinyOps — Enforcement + intelligence layer for your dev stack',
  description: 'Policies as code. AI-powered rule suggestions. TinyOps enforces standards, catches cost spikes, and blocks risky deploys before they hit production.',
};

const homeNavLinks = [
  { href: '/#features', label: 'Features' },
  { href: '/#how-it-works', label: 'How It Works' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/changelog', label: 'Changelog' },
  { href: 'https://docs.tinyops.cc', label: 'Docs' },
];

export default function HomePage() {
  return (
    <main className="min-h-screen bg-surface-primary">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-[100] focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-surface-primary">
        Skip to main content
      </a>

      <MarketingNav links={homeNavLinks} />

      <HeroSection />
      <ScrollFeatures />

      {/* Problem statement */}
      <BeforeAfter />

      {/* How it works */}
      <HowItWorks />

      {/* Feature deep dives */}
      <div id="features" className="scroll-mt-24">
        <BentoProtect />
        <SectionAutomate />
        <BentoGovern />
        <OptimizeCards />
      </div>

      {/* Ecosystem */}
      <IntegrationGrid />
      <SecuritySection />

      {/* Recent updates */}
      <LandingUpdates />

      {/* Close */}
      <FaqSection />
      <DemoVideo />
      <CTABanner />
      <MarketingFooter />
    </main>
  );
}
