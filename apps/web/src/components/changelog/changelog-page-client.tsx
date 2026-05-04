'use client';

import { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import { Rss, Check } from 'lucide-react';
import { MarketingNav } from '@/components/marketing/marketing-nav';
import { MarketingFooter } from '@/components/marketing/marketing-footer';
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
      <MarketingNav />

      {/* Hero */}
      <section className="pt-32 md:pt-40 pb-12 px-6">
        <div className="max-w-4xl mx-auto">
          <h1 className="text-3xl md:text-5xl font-bold tracking-tight text-content-primary mb-4">
            What we&apos;ve been shipping
          </h1>
          <div className="flex items-center justify-between gap-4">
            <p className="text-base text-content-secondary">
              Product updates, improvements, and fixes.
            </p>
            <button
              onClick={handleRssCopy}
              className="flex items-center gap-1.5 text-xs text-content-tertiary hover:text-content-secondary transition-colors shrink-0"
              aria-label={rssCopied ? 'RSS URL copied' : 'Copy RSS feed URL'}
            >
              {rssCopied ? <Check className="h-3.5 w-3.5 text-accent" /> : <Rss className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{rssCopied ? 'Copied!' : 'RSS'}</span>
            </button>
          </div>
        </div>
      </section>

      {/* Filter bar */}
      <div className="sticky top-20 z-20 bg-surface-primary/80 backdrop-blur-sm border-b border-edge/30 py-3 px-6 mb-12">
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
