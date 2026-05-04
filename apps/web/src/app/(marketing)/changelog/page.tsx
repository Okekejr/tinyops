import { Suspense } from 'react';
import type { Metadata } from 'next';
import { getAllEntries } from '@/lib/changelog';
import { ChangelogPageClient } from '@/components/changelog/changelog-page-client';

export const dynamic = 'force-static';

export const metadata: Metadata = {
  title: 'Changelog | TinyOps',
  description: 'Product updates, improvements, and fixes for TinyOps.',
  alternates: { canonical: 'https://tinyops.cc/changelog' },
  openGraph: {
    title: 'Changelog | TinyOps',
    description: 'Product updates, improvements, and fixes for TinyOps.',
    type: 'website',
  },
};

export default async function ChangelogPage() {
  const entries = await getAllEntries();
  const meta = entries.map(({ body: _body, ...rest }) => rest);

  return (
    <Suspense>
      <ChangelogPageClient entries={meta} />
    </Suspense>
  );
}
