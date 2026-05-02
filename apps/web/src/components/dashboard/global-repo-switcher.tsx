'use client';

import { useState, useEffect, useRef, useCallback, useId } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { FolderGit2, ChevronDown, Search, Check, Plug, X } from 'lucide-react';
import { useRepoContext } from '@/contexts/repo-context';
import { Tooltip } from '@/components/ui/tooltip';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

const SEEN_KEY = 'tinyops:repo-switcher-seen';

function formatRepoName(fullName: string): { org: string; name: string } {
  const idx = fullName.indexOf('/');
  if (idx === -1) return { org: '', name: fullName };
  return { org: fullName.slice(0, idx), name: fullName.slice(idx + 1) };
}

export function GlobalRepoSwitcher() {
  const {
    activeRepo,
    setRepo,
    repos,
    recentRepos,
    isLoadingRepos,
  } = useRepoContext();

  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [activeIndex, setActiveIndex] = useState(-1);
  const [hasSeenSwitcher, setHasSeenSwitcher] = useState(true);
  const [glowPulse, setGlowPulse] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const prevRepoRef = useRef(activeRepo);
  const prefersReducedMotion = useReducedMotion();
  const listboxId = useId();

  const allOrgs = new Set(repos.map((r) => formatRepoName(r.fullName).org));
  const singleOrg = allOrgs.size <= 1;

  const filtered = search
    ? repos.filter((r) => r.fullName.toLowerCase().includes(search.toLowerCase()))
    : repos;

  const recentFiltered = search
    ? recentRepos.filter((r) => r.fullName.toLowerCase().includes(search.toLowerCase()))
    : recentRepos;

  const showRecent = !search && recentFiltered.length > 0;

  // Build flat item list for keyboard navigation: [All, ...recent?, ...all]
  type NavItem = { type: 'all' } | { type: 'repo'; fullName: string };
  const navItems: NavItem[] = [
    { type: 'all' },
    ...(showRecent
      ? recentFiltered.map((r) => ({ type: 'repo' as const, fullName: r.fullName }))
      : []),
    ...filtered.map((r) => ({ type: 'repo' as const, fullName: r.fullName })),
  ];

  // First-encounter discovery
  useEffect(() => {
    const seen = localStorage.getItem(SEEN_KEY);
    setHasSeenSwitcher(seen === 'true');
  }, []);

  // Mark as seen on first open
  useEffect(() => {
    if (open && !hasSeenSwitcher) {
      localStorage.setItem(SEEN_KEY, 'true');
      setHasSeenSwitcher(true);
    }
  }, [open, hasSeenSwitcher]);

  // Glow pulse when repo changes (after initial mount)
  useEffect(() => {
    if (prevRepoRef.current !== activeRepo && prevRepoRef.current !== undefined) {
      setGlowPulse(true);
      const timer = setTimeout(() => setGlowPulse(false), 600);
      prevRepoRef.current = activeRepo;
      return () => clearTimeout(timer);
    }
    prevRepoRef.current = activeRepo;
  }, [activeRepo]);

  // Auto-focus search input when dropdown opens
  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => inputRef.current?.focus());
      setSearch('');
      setActiveIndex(-1);
    }
  }, [open]);

  // Click-outside
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  // Keyboard shortcut: Cmd+Shift+R
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === 'R' || e.key === 'r')) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const selectItem = useCallback(
    (item: NavItem) => {
      if (item.type === 'all') {
        setRepo(null);
      } else {
        setRepo(item.fullName);
      }
      setOpen(false);
    },
    [setRepo, repos],
  );

  // Keyboard navigation inside dropdown
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => Math.min(i + 1, navItems.length - 1));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) => Math.max(i - 1, 0));
        return;
      }
      if (e.key === 'Enter' && activeIndex >= 0 && navItems[activeIndex]) {
        e.preventDefault();
        selectItem(navItems[activeIndex]);
      }
    },
    [activeIndex, navItems, selectItem],
  );

  // Scroll active item into view
  useEffect(() => {
    if (activeIndex < 0 || !listRef.current) return;
    const items = listRef.current.querySelectorAll('[role="option"]');
    items[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  // Trigger display
  const triggerLabel = activeRepo
    ? formatRepoName(activeRepo)
    : null;

  const noRepos = !isLoadingRepos && repos.length === 0;

  const transition = prefersReducedMotion
    ? { duration: 0 }
    : { duration: 0.15, ease: [0.25, 0.46, 0.45, 0.94] };

  return (
    <div ref={containerRef} className="relative">
      {/* Trigger */}
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={activeRepo ? `Repository: ${activeRepo}` : 'All repositories'}
        className={cn(
          'group flex items-center gap-2 rounded-lg px-2.5 py-1.5 transition-all duration-150',
          'border hover:border-edge',
          activeRepo
            ? 'bg-accent/5 border-accent/20'
            : 'border-edge/40',
          glowPulse && 'shadow-[0_0_0_3px_rgba(var(--accent-base),0.15)]',
          noRepos && 'opacity-70',
        )}
      >
        <FolderGit2 className="h-4 w-4 text-content-tertiary shrink-0" />

        {isLoadingRepos ? (
          <Skeleton className="h-3.5 w-24" />
        ) : noRepos ? (
          <span className="text-xs text-content-tertiary">Connect a repo</span>
        ) : triggerLabel ? (
          <Tooltip content={activeRepo!} side="bottom">
            <span className="text-xs max-w-[200px] truncate">
              {singleOrg ? (
                <span className="text-content-primary font-medium">{triggerLabel.name}</span>
              ) : (
                <>
                  <span className="text-content-tertiary">{triggerLabel.org}/</span>
                  <span className="text-content-primary font-medium">{triggerLabel.name}</span>
                </>
              )}
            </span>
          </Tooltip>
        ) : (
          <span className="text-xs text-content-secondary">All repositories</span>
        )}

        <ChevronDown className={cn(
          'h-3 w-3 text-content-tertiary transition-transform duration-150',
          open && 'rotate-180',
        )} />

        {/* Pulsing discovery dot */}
        {!hasSeenSwitcher && repos.length >= 2 && (
          <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-accent animate-pulse" />
        )}
      </button>

      {/* Dropdown */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.95 }}
            transition={transition}
            role="dialog"
            aria-label="Switch repository"
            onKeyDown={handleKeyDown}
            className={cn(
              'absolute top-full left-0 mt-2 w-80',
              'rounded-xl border border-edge bg-surface-secondary shadow-xl overflow-hidden',
              'z-[var(--z-dropdown)]',
            )}
          >
            {/* Search */}
            <div className="flex items-center gap-2 px-3 py-2.5 border-b border-edge/50">
              <Search className="h-3.5 w-3.5 text-content-tertiary shrink-0" />
              <input
                ref={inputRef}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setActiveIndex(-1);
                }}
                placeholder="Search repositories..."
                aria-label="Search repositories"
                className="flex-1 bg-transparent text-sm text-content-primary placeholder:text-content-tertiary outline-none"
              />
              {search && (
                <button
                  onClick={() => setSearch('')}
                  className="text-content-tertiary hover:text-content-secondary"
                  aria-label="Clear search"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            {/* Items */}
            <div
              ref={listRef}
              role="listbox"
              id={listboxId}
              aria-label="Repositories"
              aria-activedescendant={activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined}
              className="max-h-[320px] overflow-y-auto py-1"
            >
              {/* "All repositories" option */}
              <button
                role="option"
                aria-selected={!activeRepo}
                onClick={() => selectItem({ type: 'all' })}
                onMouseEnter={() => setActiveIndex(0)}
                className={cn(
                  'flex w-full items-center gap-3 px-3 py-2 text-sm transition-colors',
                  activeIndex === 0
                    ? 'bg-accent/10'
                    : 'hover:bg-surface-tertiary',
                  !activeRepo && 'bg-accent/5',
                )}
              >
                <span className="h-2 w-2 rounded-full bg-content-tertiary/30 shrink-0" />
                <span className="text-content-primary font-medium">All repositories</span>
                <span className="ml-auto text-2xs text-content-tertiary">{repos.length}</span>
                {!activeRepo && <Check className="h-3 w-3 text-accent shrink-0" />}
              </button>

              {/* Recent section */}
              {showRecent && (
                <>
                  <div role="presentation" className="px-3 pt-3 pb-1">
                    <span className="text-2xs font-medium text-content-tertiary uppercase tracking-wider">Recent</span>
                  </div>
                  {recentFiltered.map((repo, i) => {
                    const globalIdx = 1 + i;
                    const { org, name } = formatRepoName(repo.fullName);
                    const isActive = repo.fullName === activeRepo;
                    return (
                      <button
                        key={`recent-${repo.id}`}
                        role="option"
                        aria-selected={isActive}
                        onClick={() => selectItem({ type: 'repo', fullName: repo.fullName })}
                        onMouseEnter={() => setActiveIndex(globalIdx)}
                        className={cn(
                          'flex w-full items-center gap-3 px-3 py-2 text-sm transition-colors',
                          activeIndex === globalIdx
                            ? 'bg-accent/10'
                            : 'hover:bg-surface-tertiary',
                          isActive && 'bg-accent/5',
                        )}
                      >
                        <span className="h-2 w-2 rounded-full bg-content-tertiary/20 shrink-0" />
                        <span className="text-xs truncate">
                          {singleOrg ? (
                            <span className="text-content-primary">{name}</span>
                          ) : (
                            <>
                              <span className="text-content-tertiary">{org}/</span>
                              <span className="text-content-primary">{name}</span>
                            </>
                          )}
                        </span>
                        {isActive && <Check className="h-3 w-3 text-accent shrink-0 ml-auto" />}
                      </button>
                    );
                  })}
                  <div role="separator" className="my-1 border-t border-edge/30" />
                </>
              )}

              {/* All repositories section */}
              {filtered.length > 0 && (
                <>
                  {showRecent && (
                    <div role="presentation" className="px-3 pt-2 pb-1">
                      <span className="text-2xs font-medium text-content-tertiary uppercase tracking-wider">All repositories</span>
                    </div>
                  )}
                  {filtered.map((repo, i) => {
                    const globalIdx = (showRecent ? 1 + recentFiltered.length : 1) + i;
                    const { org, name } = formatRepoName(repo.fullName);
                    const isActive = repo.fullName === activeRepo;
                    return (
                      <button
                        key={repo.id}
                        role="option"
                        aria-selected={isActive}
                        onClick={() => selectItem({ type: 'repo', fullName: repo.fullName })}
                        onMouseEnter={() => setActiveIndex(globalIdx)}
                        className={cn(
                          'flex w-full items-center gap-3 px-3 py-2 text-sm transition-colors',
                          activeIndex === globalIdx
                            ? 'bg-accent/10'
                            : 'hover:bg-surface-tertiary',
                          isActive && 'bg-accent/5',
                        )}
                      >
                        <span className="h-2 w-2 rounded-full bg-content-tertiary/20 shrink-0" />
                        <span className="text-xs truncate">
                          {singleOrg ? (
                            <span className="text-content-primary">{name}</span>
                          ) : (
                            <>
                              <span className="text-content-tertiary">{org}/</span>
                              <span className="text-content-primary">{name}</span>
                            </>
                          )}
                        </span>
                        {isActive && <Check className="h-3 w-3 text-accent shrink-0 ml-auto" />}
                      </button>
                    );
                  })}
                </>
              )}

              {/* Loading */}
              {isLoadingRepos && (
                <div className="px-3 py-2 space-y-2">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <div key={i} className="flex items-center gap-3">
                      <Skeleton variant="circular" className="h-2 w-2" />
                      <Skeleton className="h-3.5 w-32" />
                    </div>
                  ))}
                </div>
              )}

              {/* Empty search */}
              {!isLoadingRepos && search && filtered.length === 0 && (
                <div className="px-3 py-6 text-center">
                  <p className="text-xs text-content-tertiary">No repositories matching &ldquo;{search}&rdquo;</p>
                </div>
              )}

              {/* No repos connected */}
              {noRepos && !search && (
                <div className="px-3 py-6 text-center">
                  <Plug className="h-5 w-5 text-content-tertiary mx-auto mb-2" />
                  <p className="text-xs text-content-tertiary">No repositories connected</p>
                  <a
                    href="/integrations"
                    className="text-xs text-accent hover:underline mt-1 inline-block"
                  >
                    Connect GitHub
                  </a>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between px-3 py-2 border-t border-edge/50 text-2xs text-content-tertiary">
              <a href="/integrations" className="hover:text-content-secondary transition-colors">
                Manage repos
              </a>
              <kbd className="inline-flex items-center gap-0.5 font-mono">
                <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded border border-edge bg-surface-tertiary px-1">⌘</span>
                <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded border border-edge bg-surface-tertiary px-1">⇧</span>
                <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded border border-edge bg-surface-tertiary px-1">R</span>
              </kbd>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
