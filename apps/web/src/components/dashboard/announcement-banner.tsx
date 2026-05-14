'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { Sparkles, X } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { logger } from '@/lib/logger';
import type { ChangelogEntry } from '@/lib/changelog-types';

const DISMISSED_KEY = 'tinyops:banner-dismissed-at';
const MAX_AGE_DAYS = 30;

type EntryMeta = Omit<ChangelogEntry, 'body'>;

export function AnnouncementBanner() {
  const [entry, setEntry] = useState<EntryMeta | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    fetch('/api/changelog/latest')
      .then((r) => r.json())
      .then((data: EntryMeta | null) => {
        if (!data) return;

        const entryDate = new Date(data.date + 'T00:00:00');
        const age = (Date.now() - entryDate.getTime()) / (1000 * 60 * 60 * 24);
        if (age > MAX_AGE_DAYS) return;

        const dismissedAt = localStorage.getItem(DISMISSED_KEY);
        if (dismissedAt && data.date <= dismissedAt) return;

        setEntry(data);
        setVisible(true);
      })
      .catch((err) => { logger.error('Failed to load announcements', { err }); });
  }, []);

  const dismiss = () => {
    setVisible(false);
    localStorage.setItem(DISMISSED_KEY, new Date().toISOString());
  };

  return (
    <AnimatePresence>
      {visible && entry && (
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: 0.2 }}
          role="status"
          aria-label="Product announcement"
          className="rounded-xl border border-accent/15 bg-accent/5 px-4 py-3 mb-4"
        >
          <div className="flex items-center gap-3">
            <Sparkles className="h-4 w-4 text-accent shrink-0" />

            <p className="text-sm text-content-primary truncate flex-1 min-w-0">
              <span className="font-medium">New:</span> {entry.title}
            </p>

            <div className="flex items-center gap-2 shrink-0">
              <Link
                href={entry.featureUrl}
                className="text-xs text-accent hover:underline whitespace-nowrap"
              >
                Try it <span aria-hidden="true">&rarr;</span>
              </Link>

              <Link
                href={`/changelog#${entry.slug}`}
                className="hidden md:inline-flex text-xs text-content-tertiary hover:text-content-secondary whitespace-nowrap"
              >
                See changelog
              </Link>

              <button
                onClick={dismiss}
                className="text-content-tertiary hover:text-content-secondary transition-colors"
                aria-label="Dismiss announcement"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
