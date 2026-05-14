import { Metadata } from 'next';
import { WaitlistHero } from '@/components/marketing/waitlist-hero';
import { MarketingNav } from '@/components/marketing/marketing-nav';
import { MarketingFooter } from '@/components/marketing/marketing-footer';

export const metadata: Metadata = {
  title: 'TinyOps — Join the Waitlist',
  description:
    'Enforcement + intelligence layer for your dev stack. Join the waitlist for early access.',
  robots: { index: true, follow: true },
  openGraph: {
    title: 'TinyOps — Join the Waitlist',
    description:
      'Enforcement + intelligence layer for your dev stack. Join the waitlist for early access.',
    type: 'website',
    url: 'https://tinyops.cc/waitlist',
    images: [{ url: 'https://tinyops.cc/og/waitlist.png', width: 1200, height: 630 }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'TinyOps — Join the Waitlist',
    description:
      'Enforcement + intelligence layer for your dev stack. Join the waitlist for early access.',
    images: ['https://tinyops.cc/og/waitlist.png'],
  },
};

export default function WaitlistPage() {
  return (
    <main className="min-h-screen bg-surface-primary">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-50 focus:px-4 focus:py-2 focus:bg-accent focus:text-white focus:rounded">
        Skip to content
      </a>
      <MarketingNav links={[{ href: '/waitlist', label: 'Waitlist' }, { href: '/changelog', label: 'Changelog' }]} />
      <WaitlistHero />
      <MarketingFooter />
      <noscript>
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-surface-primary p-8 text-center">
          <p className="text-content-primary text-lg">
            To join the TinyOps waitlist, email <a href="mailto:hello@tinyops.cc" className="text-accent underline">hello@tinyops.cc</a>
          </p>
        </div>
      </noscript>
    </main>
  );
}
