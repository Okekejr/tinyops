'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { Sparkles, X } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

interface FeatureCalloutProps {
  slug: string;
  title: string;
  actionLabel: string;
  actionHref: string;
  publishedDate: string;
}

const MAX_AGE_DAYS = 30;

export function FeatureCallout({ slug, title, actionLabel, actionHref, publishedDate }: FeatureCalloutProps) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const key = `tinyops:feature-callout-${slug}`;
    const dismissed = localStorage.getItem(key);
    if (dismissed) return;

    const published = new Date(publishedDate + 'T00:00:00');
    const age = (Date.now() - published.getTime()) / (1000 * 60 * 60 * 24);
    if (age > MAX_AGE_DAYS) return;

    setVisible(true);
  }, [slug, publishedDate]);

  const dismiss = () => {
    setVisible(false);
    localStorage.setItem(`tinyops:feature-callout-${slug}`, new Date().toISOString());
  };

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: 0.15 }}
          className="rounded-lg border border-accent/10 bg-accent/5 px-3 py-2 mb-4"
        >
          <div className="flex items-center gap-2">
            <Sparkles className="h-3 w-3 text-accent shrink-0" />
            <p className="text-xs text-content-primary flex-1 min-w-0 truncate">
              {title}
            </p>
            <Link
              href={actionHref}
              className="text-xs text-accent hover:underline whitespace-nowrap shrink-0"
            >
              {actionLabel} <span aria-hidden="true">&rarr;</span>
            </Link>
            <button
              onClick={dismiss}
              className="text-content-tertiary hover:text-content-secondary transition-colors shrink-0"
              aria-label="Dismiss"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
