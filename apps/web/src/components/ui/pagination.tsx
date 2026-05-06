'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { timing } from './motion';

interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  className?: string;
}

export function Pagination({ page, pageSize, total, onPageChange, className }: PaginationProps) {
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);
  const totalPages = Math.ceil(total / pageSize);
  const hasPrev = page > 1;
  const hasNext = page < totalPages;
  const [announcement, setAnnouncement] = useState('');
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    if (totalPages > 0 && page > totalPages) {
      onPageChange(totalPages);
    }
  }, [total, totalPages, page, onPageChange]);

  useEffect(() => {
    setAnnouncement(`Showing ${start} to ${end} of ${total} items, page ${page} of ${totalPages}`);
  }, [page, start, end, total, totalPages]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === '[' && hasPrev) onPageChange(page - 1);
      if (e.key === ']' && hasNext) onPageChange(page + 1);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [page, hasPrev, hasNext, onPageChange]);

  if (total <= 0 || pageSize <= 0 || total <= pageSize) return null;

  const buttonClass = cn(
    'relative flex h-7 w-7 items-center justify-center rounded-lg',
    'text-content-secondary transition-colors',
    'hover:bg-surface-tertiary',
    'disabled:opacity-40 disabled:pointer-events-none',
    'focus-visible:ring-2 focus-visible:ring-accent/30 focus-visible:outline-none',
    'before:absolute before:inset-[-8px] before:content-[""]',
  );

  return (
    <div className={cn('flex items-center justify-between', className)}>
      <span className="text-2xs text-content-tertiary font-mono tabular-nums">
        {start}&ndash;{end} of {total}
      </span>
      <div className="flex items-center gap-1">
        <motion.button
          whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
          transition={timing.micro}
          disabled={!hasPrev}
          onClick={() => onPageChange(page - 1)}
          className={buttonClass}
          aria-label="Previous page"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </motion.button>
        <motion.button
          whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
          transition={timing.micro}
          disabled={!hasNext}
          onClick={() => onPageChange(page + 1)}
          className={buttonClass}
          aria-label="Next page"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </motion.button>
      </div>
      <span className="sr-only" aria-live="polite" aria-atomic="true">{announcement}</span>
    </div>
  );
}
