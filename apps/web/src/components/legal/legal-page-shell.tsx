'use client';

import { MarketingNav } from '@/components/marketing/marketing-nav';
import { MarketingFooter } from '@/components/marketing/marketing-footer';

const LEGAL_NAV_LINKS = [
  { href: '/#features', label: 'Features' },
  { href: '/pricing', label: 'Pricing' },
  { href: 'https://docs.tinyops.cc', label: 'Docs' },
];

interface LegalPageShellProps {
  children: React.ReactNode;
}

export function LegalPageShell({ children }: LegalPageShellProps) {
  return (
    <main className="min-h-screen bg-surface-primary">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-[100] focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-surface-primary"
      >
        Skip to main content
      </a>
      <MarketingNav links={LEGAL_NAV_LINKS} />
      <div id="content">{children}</div>
      <MarketingFooter />
    </main>
  );
}
