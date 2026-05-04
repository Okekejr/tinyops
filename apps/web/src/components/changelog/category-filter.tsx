'use client';

import { useSearchParams, useRouter } from 'next/navigation';
import { useRef, useCallback, useEffect } from 'react';
import { cn } from '@/lib/utils';
import type { ChangelogCategory } from '@/lib/changelog-types';

const CATEGORIES: { value: ChangelogCategory | 'all'; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'feature', label: 'Features' },
  { value: 'improvement', label: 'Improvements' },
  { value: 'fix', label: 'Fixes' },
  { value: 'integration', label: 'Integrations' },
  { value: 'security', label: 'Security' },
];

interface CategoryFilterProps {
  className?: string;
  onSearchChange?: (query: string) => void;
  searchQuery?: string;
}

export function CategoryFilter({ className, onSearchChange, searchQuery = '' }: CategoryFilterProps) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const searchRef = useRef<HTMLInputElement>(null);
  const active = (searchParams.get('category') as ChangelogCategory | null) ?? 'all';

  const setCategory = useCallback(
    (value: string) => {
      const params = new URLSearchParams(searchParams.toString());
      if (value === 'all') {
        params.delete('category');
      } else {
        params.set('category', value);
      }
      router.replace(`?${params.toString()}`, { scroll: false });
    },
    [searchParams, router]
  );

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  return (
    <div className={cn('flex flex-col sm:flex-row items-start sm:items-center gap-3', className)}>
      <div role="group" aria-label="Filter by category" className="flex flex-wrap gap-1.5">
        {CATEGORIES.map((cat) => (
          <button
            key={cat.value}
            aria-pressed={active === cat.value}
            onClick={() => setCategory(cat.value)}
            className={cn(
              'px-3 py-1.5 rounded-lg text-xs font-medium transition-colors',
              active === cat.value
                ? 'bg-surface-tertiary text-content-primary border border-edge'
                : 'text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary'
            )}
          >
            {cat.label}
          </button>
        ))}
      </div>

      <div className="relative w-full sm:w-auto sm:ml-auto">
        <input
          ref={searchRef}
          type="text"
          placeholder="Search updates..."
          value={searchQuery}
          onChange={(e) => onSearchChange?.(e.target.value)}
          className="w-full sm:w-56 h-8 rounded-lg border border-edge bg-surface-primary px-3 text-xs text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 transition-shadow"
        />
        <kbd className="absolute right-2 top-1.5 hidden sm:inline-flex items-center gap-px text-2xs text-content-tertiary border border-edge rounded px-1 py-0.5 pointer-events-none">
          <span>⌘</span>K
        </kbd>
      </div>
    </div>
  );
}
