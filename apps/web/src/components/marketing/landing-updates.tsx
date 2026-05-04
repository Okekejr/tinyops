'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { GSAPStagger } from '@/components/motion/gsap-animations';
import { CategoryBadge } from '@/components/changelog/category-badge';
import { cn } from '@/lib/utils';
import type { ChangelogEntry } from '@/lib/changelog-types';

type EntryMeta = Omit<ChangelogEntry, 'body'>;

function SkeletonCard({ hero }: { hero?: boolean }) {
  return (
    <div className={cn(
      'rounded-2xl border border-edge/30 bg-surface-secondary/50 p-6',
      hero && 'md:row-span-2'
    )}>
      <div className="space-y-3 animate-shimmer">
        <div className="h-3 w-16 rounded bg-edge/30" />
        <div className="h-5 w-3/4 rounded bg-edge/30" />
        <div className="h-4 w-full rounded bg-edge/20" />
        <div className="h-4 w-2/3 rounded bg-edge/20" />
      </div>
    </div>
  );
}

export function LandingUpdates() {
  const [entries, setEntries] = useState<EntryMeta[] | null>(null);

  useEffect(() => {
    fetch('/api/changelog/highlighted')
      .then((r) => r.json())
      .then((data: EntryMeta[]) => {
        if (!Array.isArray(data) || data.length === 0) {
          setEntries([]);
          return;
        }

        const newest = new Date(data[0].date + 'T00:00:00');
        const age = (Date.now() - newest.getTime()) / (1000 * 60 * 60 * 24);
        if (age > 60) {
          setEntries([]);
          return;
        }

        setEntries(data);
      })
      .catch(() => setEntries([])); // intentional: hide section on error
  }, []);

  if (entries !== null && entries.length === 0) return null;

  if (entries === null) {
    return (
      <section className="py-24 md:py-32 px-6">
        <div className="max-w-6xl mx-auto">
          <div className="mb-12">
            <div className="h-3 w-24 rounded bg-edge/30 mb-4 animate-shimmer" />
            <div className="h-8 w-64 rounded bg-edge/30 animate-shimmer" />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <SkeletonCard hero />
            <SkeletonCard />
            <SkeletonCard />
          </div>
        </div>
      </section>
    );
  }

  const formatDate = (date: string) =>
    new Date(date + 'T00:00:00').toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });

  return (
    <section className="py-24 md:py-32 px-6">
      <div className="max-w-6xl mx-auto">
        <div className="mb-12 md:mb-16">
          <p className="text-sm text-accent font-medium uppercase tracking-wider mb-4">
            What&apos;s New
          </p>
          <h2 className="text-3xl md:text-5xl font-bold text-content-primary tracking-tight mb-3">
            We ship every week
          </h2>
          <p className="text-sm text-content-secondary max-w-lg">
            The latest features and improvements to TinyOps.
          </p>
        </div>

        <GSAPStagger className="grid grid-cols-1 md:grid-cols-2 gap-4" stagger={0.12}>
          {entries.map((entry, i) => (
            <Link
              key={entry.slug}
              href={`/changelog#${entry.slug}`}
              className={cn(
                'group relative rounded-2xl border border-edge/30 bg-surface-secondary/50 backdrop-blur-sm p-6 transition-all duration-200 hover:border-edge/60 hover:-translate-y-1 active:scale-[0.98]',
                i === 0 && 'md:row-span-2'
              )}
            >
              {/* Gradient area */}
              <div className={cn(
                'rounded-xl mb-4 flex items-center justify-center overflow-hidden',
                i === 0
                  ? 'h-40 md:h-full md:absolute md:inset-0 md:rounded-2xl md:opacity-20 bg-[radial-gradient(ellipse_at_top_right,rgb(var(--emerald-3)/0.15),transparent_60%)]'
                  : 'h-24 bg-gradient-to-br from-accent/5 to-transparent'
              )} />

              <div className={cn('relative', i === 0 && 'md:mt-auto')}>
                <div className="absolute top-0 right-0">
                  <CategoryBadge category={entry.category} />
                </div>

                <h3 className={cn(
                  'font-bold tracking-tight text-content-primary mb-2 pr-24',
                  i === 0 ? 'text-xl md:text-2xl' : 'text-lg'
                )}>
                  {entry.title}
                </h3>

                <p className="text-sm text-content-secondary line-clamp-2 mb-3">
                  {entry.summary}
                </p>

                <span className="text-2xs text-content-tertiary font-mono">
                  {formatDate(entry.date)}
                </span>
              </div>
            </Link>
          ))}
        </GSAPStagger>

        <div className="mt-8 text-center">
          <Link
            href="/changelog"
            className="inline-flex items-center gap-1 text-sm text-accent hover:underline"
          >
            View full changelog
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    </section>
  );
}
