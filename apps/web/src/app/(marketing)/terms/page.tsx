import type { Metadata } from 'next';
import { TermsContent } from './terms-content';

export const metadata: Metadata = {
  title: 'Terms of Service - TinyOps',
  description:
    'Terms governing your use of TinyOps, the policy enforcement platform for engineering teams.',
  alternates: { canonical: 'https://tinyops.cc/terms' },
  openGraph: {
    title: 'Terms of Service - TinyOps',
    description: 'Legal terms for using TinyOps.',
    type: 'article',
  },
};

export default function TermsPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'WebPage',
            name: 'Terms of Service',
            description:
              'Terms governing your use of TinyOps, the policy enforcement platform for engineering teams.',
            url: 'https://tinyops.cc/terms',
            inLanguage: 'en',
            isPartOf: {
              '@type': 'WebSite',
              name: 'TinyOps',
              url: 'https://tinyops.cc',
            },
            dateModified: '2026-05-01',
            publisher: {
              '@type': 'Organization',
              name: 'TinyOps',
              url: 'https://tinyops.cc',
            },
          }),
        }}
      />
      <TermsContent />
    </>
  );
}
