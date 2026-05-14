'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { ArrowRight } from 'lucide-react';
import { logger } from '@/lib/logger';

export function ChangelogPill() {
  const [entry, setEntry] = useState<{ title: string; slug: string } | null>(null);

  useEffect(() => {
    fetch('/api/changelog/latest')
      .then((res) => res.json())
      .then((data) => { if (data?.title) setEntry(data); })
      .catch((err) => { logger.error('Failed to load changelog', { err }); });
  }, []);

  if (!entry) return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: -10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
    >
      <Link
        href={`/changelog#${entry.slug}`}
        className="inline-flex items-center gap-2 rounded-full border border-edge/30 bg-surface-secondary/20 backdrop-blur-sm px-4 py-1.5 text-xs text-content-secondary hover:text-content-primary hover:border-edge/50 transition-colors"
      >
        <span className="text-accent font-medium">New</span>
        <span className="w-px h-3 bg-edge/30" />
        <span className="truncate max-w-[240px] md:max-w-[320px]">{entry.title}</span>
        <ArrowRight className="h-3 w-3 shrink-0 text-content-tertiary" />
      </Link>
    </motion.div>
  );
}
