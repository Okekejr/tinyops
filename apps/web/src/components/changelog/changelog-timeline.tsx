'use client';

import { useState, useMemo } from 'react';
import { GSAPStagger, GSAPScrollProgress } from '@/components/motion/gsap-animations';
import { ChangelogEntry } from './changelog-entry';
import { Button } from '@/components/ui/button';
import type { ChangelogEntry as ChangelogEntryType } from '@/lib/changelog-types';

type EntryMeta = Omit<ChangelogEntryType, 'body'>;

const BATCH_SIZE = 10;

function groupByMonth(entries: EntryMeta[]): { month: string; entries: EntryMeta[] }[] {
  const groups = new Map<string, EntryMeta[]>();

  for (const entry of entries) {
    const date = new Date(entry.date + 'T00:00:00');
    const key = date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    const existing = groups.get(key) ?? [];
    existing.push(entry);
    groups.set(key, existing);
  }

  return Array.from(groups, ([month, items]) => ({ month, entries: items }));
}

interface ChangelogTimelineProps {
  entries: EntryMeta[];
}

export function ChangelogTimeline({ entries }: ChangelogTimelineProps) {
  const [visibleCount, setVisibleCount] = useState(BATCH_SIZE);
  const remaining = entries.length - visibleCount;
  const months = useMemo(() => groupByMonth(entries.slice(0, visibleCount)), [entries, visibleCount]);

  if (entries.length === 0) {
    return (
      <div className="text-center py-20">
        <p className="text-sm text-content-tertiary">No updates found.</p>
      </div>
    );
  }

  return (
    <div className="relative max-w-4xl mx-auto" role="feed" aria-label="Product updates timeline">
      {/* Timeline line */}
      <div className="absolute left-[59px] top-0 bottom-0 w-px hidden md:block">
        <GSAPScrollProgress className="h-full w-full bg-edge/30" />
      </div>

      {months.map((group) => (
        <div key={group.month}>
          <h2
            id={`month-${group.month.toLowerCase().replace(/\s/g, '-')}`}
            className="text-xs font-medium text-content-tertiary uppercase tracking-wider mb-6 md:pl-[140px] pl-8"
            aria-label={`Updates from ${group.month}`}
          >
            {group.month.toUpperCase()}
          </h2>

          <GSAPStagger stagger={0.08} className="space-y-0">
            {group.entries.map((entry) => (
              <ChangelogEntry key={entry.slug} entry={entry} />
            ))}
          </GSAPStagger>
        </div>
      ))}

      {remaining > 0 && (
        <div className="text-center pt-4 pb-8">
          <Button
            variant="secondary"
            size="md"
            onClick={() => setVisibleCount((c) => c + BATCH_SIZE)}
          >
            Load {Math.min(remaining, BATCH_SIZE)} more ({remaining} remaining)
          </Button>
        </div>
      )}
    </div>
  );
}
