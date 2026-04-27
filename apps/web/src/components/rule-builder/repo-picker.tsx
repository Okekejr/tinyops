'use client';

import { useState, useRef, useEffect, useCallback, useId } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Search, Check, Loader2, X, Lock, Globe } from 'lucide-react';
import { useGitHubRepos } from '@/hooks/use-github-repos';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { GitHubRepo } from '@tinyops/shared';

interface RepoPickerComboboxProps {
  value: string;
  onChange: (repo: string) => void;
  embedded?: boolean;
}

const inputClass =
  'w-full h-9 pl-8 pr-8 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all';

export function RepoPickerCombobox({ value, onChange, embedded }: RepoPickerComboboxProps) {
  const instanceId = useId();
  const listboxId = `repo-listbox-${instanceId}`;
  const [open, setOpen] = useState(!!embedded);
  const [activeIndex, setActiveIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const loadMoreRef = useRef<HTMLLIElement>(null);

  const {
    repos,
    isLoading,
    isSlow,
    error,
    search,
    setSearch,
    hasMore,
    loadMore,
    retry,
    recentRepos,
    selectRepo,
  } = useGitHubRepos();

  const allItems = open ? repos : [];
  const showRecent = !search && recentRepos.length > 0;

  useEffect(() => {
    if (embedded) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [embedded]);

  useEffect(() => {
    if (!loadMoreRef.current || !hasMore || isLoading) return;
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) loadMore(); },
      { threshold: 0.5 },
    );
    observer.observe(loadMoreRef.current);
    return () => observer.disconnect();
  }, [hasMore, isLoading, loadMore, allItems.length]);

  const handleSelect = useCallback((repo: GitHubRepo) => {
    onChange(repo.fullName);
    selectRepo(repo);
    if (!embedded) {
      setOpen(false);
      inputRef.current?.blur();
    }
    setSearch('');
    setActiveIndex(-1);
  }, [onChange, selectRepo, setSearch, embedded]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter') {
        setOpen(true);
        e.preventDefault();
      }
      return;
    }

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActiveIndex((prev) => Math.min(prev + 1, allItems.length - 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setActiveIndex((prev) => Math.max(prev - 1, 0));
        break;
      case 'Enter':
        e.preventDefault();
        if (activeIndex >= 0 && activeIndex < allItems.length) {
          handleSelect(allItems[activeIndex]);
        }
        break;
      case 'Escape':
        e.preventDefault();
        setOpen(false);
        setActiveIndex(-1);
        break;
    }
  };

  const selectedRepo = repos.find((r) => r.fullName === value) ?? recentRepos.find((r) => r.fullName === value);

  return (
    <div ref={containerRef} className="relative">
      <div aria-owns={listboxId}>
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-content-tertiary pointer-events-none" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded={open}
            aria-haspopup="listbox"
            aria-autocomplete="list"
            aria-controls={listboxId}
            aria-activedescendant={activeIndex >= 0 ? `repo-option-${instanceId}-${activeIndex}` : undefined}
            placeholder={value || 'Search repositories...'}
            value={open ? search : ''}
            onChange={(e) => {
              setSearch(e.target.value);
              setActiveIndex(-1);
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={handleKeyDown}
            className={cn(inputClass, value && !open && 'text-content-primary')}
          />
          {isLoading && open && (
            <Loader2 className="absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-content-tertiary animate-spin" />
          )}
          {value && !open && (
            <button
              onClick={(e) => { e.stopPropagation(); onChange(''); }}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 flex items-center justify-center rounded hover:bg-surface-tertiary"
            >
              <X className="h-3 w-3 text-content-tertiary" />
            </button>
          )}
        </div>

        {!open && value && selectedRepo && (
          <div className="mt-1.5 flex items-center gap-2 text-xs text-content-secondary">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={selectedRepo.ownerAvatar} alt="" className="h-4 w-4 rounded-full" />
            <span>{value}</span>
            {selectedRepo.private ? <Lock className="h-3 w-3 text-content-tertiary" /> : <Globe className="h-3 w-3 text-content-tertiary" />}
          </div>
        )}
      </div>

      <AnimatePresence>
        {open && (
          <motion.ul
            id={listboxId}
            ref={listRef}
            role="listbox"
            aria-label="Repositories"
            initial={embedded ? false : { opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={embedded ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className={cn(
              'mt-1 w-full overflow-auto rounded-lg',
              embedded
                ? 'max-h-48'
                : 'absolute z-50 max-h-64 border border-edge bg-surface-secondary shadow-lg',
            )}
          >
            {isLoading && !repos.length && (
              <div className="p-2 space-y-2" aria-live="polite" aria-label="Loading repositories">
                {[...Array(3)].map((_, i) => (
                  <div key={i} className="flex items-center gap-2 px-2 py-1.5">
                    <Skeleton className="h-5 w-5 rounded-full" />
                    <Skeleton className="h-4 w-40" />
                  </div>
                ))}
              </div>
            )}

            {isLoading && isSlow && (
              <li className="text-2xs text-content-tertiary text-center py-2 animate-pulse">
                Still loading...
              </li>
            )}

            {showRecent && !isLoading && (
              <>
                <li className="text-2xs text-content-tertiary px-3 pt-2 pb-1 uppercase tracking-wider" role="presentation">
                  Recent
                </li>
                {recentRepos.map((repo) => (
                  <RepoItem
                    key={`recent-${repo.id}`}
                    repo={repo}
                    selected={repo.fullName === value}
                    onSelect={() => handleSelect(repo)}
                    active={false}
                  />
                ))}
                <li className="border-b border-edge my-1" role="separator" />
              </>
            )}

            {allItems.map((repo, i) => (
              <RepoItem
                key={repo.id}
                id={`repo-option-${instanceId}-${i}`}
                repo={repo}
                selected={repo.fullName === value}
                active={i === activeIndex}
                onSelect={() => handleSelect(repo)}
                index={i}
              />
            ))}

            {hasMore && (
              <li ref={loadMoreRef} className="text-2xs text-content-tertiary text-center py-2">
                {isLoading ? 'Loading more...' : 'Scroll for more'}
              </li>
            )}

            {!isLoading && !repos.length && search && (
              <li className="px-3 py-6 text-center">
                <p className="text-xs text-content-tertiary">No repos matching &ldquo;{search}&rdquo;</p>
                <button onClick={() => setSearch('')} className="text-2xs text-accent hover:text-accent-muted mt-1">
                  Clear search
                </button>
              </li>
            )}

            {!isLoading && !repos.length && !search && !recentRepos.length && (
              <li className="px-3 py-6 text-center">
                <p className="text-xs text-content-tertiary">No repositories found. Check that your token has the <code className="text-accent">repo</code> scope.</p>
              </li>
            )}

            {error?.type === 'expired' && (
              <li className="px-3 py-4 text-center">
                <p className="text-xs text-danger mb-2">GitHub connection expired</p>
                <Button variant="secondary" size="sm">Reconnect</Button>
              </li>
            )}
            {error?.type === 'rate_limited' && (
              <li className="px-3 py-4 text-center">
                <p className="text-xs text-warning mb-2">Rate limited by GitHub</p>
                <Button variant="secondary" size="sm" onClick={retry}>Retry</Button>
              </li>
            )}
            {error?.type === 'network' && (
              <li className="px-3 py-4 text-center">
                <p className="text-xs text-content-tertiary mb-2">Couldn&apos;t reach GitHub</p>
                <Button variant="secondary" size="sm" onClick={retry}>Retry</Button>
              </li>
            )}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}

function RepoItem({
  repo,
  selected,
  active,
  onSelect,
  id,
  index,
}: {
  repo: GitHubRepo;
  selected: boolean;
  active: boolean;
  onSelect: () => void;
  id?: string;
  index?: number;
}) {
  const prefersReducedMotion = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  return (
    <motion.li
      id={id}
      role="option"
      aria-selected={selected}
      initial={prefersReducedMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={index !== undefined && !prefersReducedMotion ? { delay: Math.min(index * 0.05, 0.3) } : undefined}
      onClick={onSelect}
      className={cn(
        'flex items-center gap-2.5 px-3 min-h-[44px] cursor-pointer transition-colors',
        active ? 'bg-accent/10' : 'hover:bg-surface-tertiary',
        selected && 'bg-accent/5',
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={repo.ownerAvatar}
        alt=""
        className="h-5 w-5 rounded-full shrink-0"
      />
      <span className="text-sm text-content-primary truncate flex-1">{repo.fullName}</span>
      <span className={cn(
        'text-2xs px-1.5 py-0.5 rounded shrink-0',
        repo.private
          ? 'bg-warning/10 text-warning'
          : 'bg-surface-tertiary text-content-tertiary',
      )}>
        {repo.private ? 'Private' : 'Public'}
      </span>
      {selected && <Check className="h-3.5 w-3.5 text-accent shrink-0" />}
    </motion.li>
  );
}
