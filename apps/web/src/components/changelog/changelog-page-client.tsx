'use client';

import { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import { Rss, Check } from 'lucide-react';
import { MarketingNav } from '@/components/marketing/marketing-nav';
import { MarketingFooter } from '@/components/marketing/marketing-footer';
import { ScrollFadeIn } from '@/components/motion/scroll-fade-in';
import { CategoryFilter } from './category-filter';
import { ChangelogTimeline } from './changelog-timeline';
import type { ChangelogEntry, ChangelogCategory } from '@/lib/changelog-types';

type EntryMeta = Omit<ChangelogEntry, 'body'>;

interface ChangelogPageClientProps {
  entries: EntryMeta[];
}

export function ChangelogPageClient({ entries }: ChangelogPageClientProps) {
  const searchParams = useSearchParams();
  const [searchQuery, setSearchQuery] = useState('');
  const [rssCopied, setRssCopied] = useState(false);
  const active = searchParams.get('category') as ChangelogCategory | null;

  useEffect(() => {
    localStorage.setItem('tinyops:changelog-last-seen', new Date().toISOString());
  }, []);

  const filteredEntries = useMemo(() => {
    let result = entries;
    if (active && active !== ('all' as string)) {
      result = result.filter((e) => e.category === active);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      result = result.filter(
        (e) =>
          e.title.toLowerCase().includes(q) ||
          e.summary.toLowerCase().includes(q)
      );
    }
    return result;
  }, [entries, active, searchQuery]);

  const handleRssCopy = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/changelog/rss.xml`);
      setRssCopied(true);
      setTimeout(() => setRssCopied(false), 2000);
    } catch { /* intentional: user can copy from address bar */ }
  };

  return (
    <main className="min-h-screen bg-surface-primary">
      <MarketingNav links={[
        { href: '/pricing', label: 'Pricing' },
        { href: '/changelog', label: 'Changelog' },
        { href: 'https://docs.tinyops.cc', label: 'Docs' },
      ]} />

      {/* Hero */}
      <section className="pt-32 md:pt-44 pb-12 px-6">
        <div className="max-w-4xl mx-auto">
          <ScrollFadeIn>
            <p className="text-sm font-medium text-accent mb-4 tracking-wide">Changelog</p>
            <h1 className="text-4xl md:text-6xl font-bold tracking-tight text-content-primary leading-none mb-5">
              What we&apos;ve been
              <br />
              shipping.
            </h1>
          </ScrollFadeIn>
          <ScrollFadeIn delay={0.1}>
            <div className="flex items-center justify-between gap-4">
              <p className="text-base text-content-secondary max-w-md">
                Product updates, improvements, and fixes. Follow along as we build.
              </p>
              <button
                onClick={handleRssCopy}
                className="flex items-center gap-2 text-xs text-content-tertiary hover:text-content-secondary transition-colors shrink-0 rounded-lg border border-edge/40 px-3 py-2 hover:border-edge"
                aria-label={rssCopied ? 'RSS URL copied' : 'Copy RSS feed URL'}
              >
                {rssCopied ? <Check className="h-3.5 w-3.5 text-accent" /> : <Rss className="h-3.5 w-3.5" />}
                <span>{rssCopied ? 'Copied!' : 'RSS Feed'}</span>
              </button>
            </div>
          </ScrollFadeIn>
        </div>
      </section>

      {/* Filter bar */}
      <div className="sticky top-20 z-20 bg-surface-primary/80 backdrop-blur-md border-b border-edge/20 py-3 px-6 mb-12">
        <div className="max-w-4xl mx-auto">
          <CategoryFilter
            onSearchChange={setSearchQuery}
            searchQuery={searchQuery}
          />
        </div>
      </div>

      {/* Timeline */}
      <div className="px-6 pb-24">
        <ChangelogTimeline entries={filteredEntries} />
      </div>

      <MarketingFooter />
    </main>
  );
}
