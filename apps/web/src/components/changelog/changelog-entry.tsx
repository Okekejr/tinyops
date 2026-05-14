'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { CategoryBadge } from './category-badge';
import type { ChangelogEntry as ChangelogEntryType } from '@/lib/changelog-types';

type EntryMeta = Omit<ChangelogEntryType, 'body'>;

interface ChangelogEntryProps {
  entry: EntryMeta;
}

export function ChangelogEntry({ entry }: ChangelogEntryProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [highlighted, setHighlighted] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.location.hash !== `#${entry.slug}`) return;

    const timer = setTimeout(() => {
      ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlighted(true);
      setTimeout(() => setHighlighted(false), 3000);
    }, 300);

    return () => clearTimeout(timer);
  }, [entry.slug]);

  const formattedDate = new Date(entry.date + 'T00:00:00').toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  return (
    <div
      ref={ref}
      id={entry.slug}
      className="relative pl-8 md:pl-0 md:grid md:grid-cols-[120px_1fr] gap-6 scroll-mt-32"
    >
      {/* Timeline dot — desktop */}
      <div className="hidden md:flex flex-col items-center pt-1.5">
        <div
          className={cn(
            'rounded-full shrink-0',
            entry.highlight
              ? 'w-2 h-2 bg-accent ring-4 ring-accent/10'
              : 'w-1.5 h-1.5 bg-content-tertiary/40'
          )}
        />
      </div>

      {/* Content */}
      <div className={cn(
        'pb-10 rounded-xl px-4 py-3 -mx-4 transition-colors duration-700',
        highlighted ? 'bg-accent/5' : 'bg-transparent'
      )}>
        {/* Timeline dot — mobile */}
        <div
          className={cn(
            'absolute left-0 top-2 rounded-full md:hidden',
            entry.highlight
              ? 'w-1.5 h-1.5 bg-accent ring-2 ring-accent/10'
              : 'w-1 h-1 bg-content-tertiary/40'
          )}
        />

        <div className="flex flex-wrap items-center gap-2 mb-1.5">
          <CategoryBadge category={entry.category} />
          <span className="text-2xs text-content-tertiary font-mono">{formattedDate}</span>
        </div>

        <h3 className="text-lg font-bold tracking-tight text-content-primary mb-1.5">
          {entry.title}
        </h3>

        <p className="text-sm text-content-secondary leading-relaxed mb-3">
          {entry.summary}
        </p>

        <Link
          href={entry.featureUrl}
          className="text-sm text-accent hover:underline inline-flex items-center gap-1"
        >
          Try it
          <span aria-hidden="true">&rarr;</span>
        </Link>
      </div>
    </div>
  );
}
