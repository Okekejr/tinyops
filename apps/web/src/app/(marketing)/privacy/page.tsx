import type { Metadata } from 'next';
import { PrivacyContent } from './privacy-content';

export const metadata: Metadata = {
  title: 'Privacy Policy - TinyOps',
  description:
    'How TinyOps collects, stores, and protects your data. AES-256 encryption, no tracking cookies, no data selling.',
  alternates: { canonical: 'https://tinyops.cc/privacy' },
  openGraph: {
    title: 'Privacy Policy - TinyOps',
    description: 'How TinyOps handles your data with transparency and security.',
    type: 'article',
  },
};

export default function PrivacyPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'WebPage',
            name: 'Privacy Policy',
            description:
              'How TinyOps collects, stores, and protects your data.',
            url: 'https://tinyops.cc/privacy',
            inLanguage: 'en',
            publisher: {
              '@type': 'Organization',
              name: 'TinyOps',
              url: 'https://tinyops.cc',
            },
            dateModified: '2026-05-01',
            datePublished: '2026-05-01',
          }),
        }}
      />
      <PrivacyContent />
    </>
  );
}
