'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDown } from 'lucide-react';
import { RepoPickerCombobox } from '@/components/rule-builder/repo-picker';
import { RepoSwitchConfirm } from './repo-switch-confirm';
import { cn } from '@/lib/utils';

interface RepoSwitcherProps {
  currentRepo: string;
  healthScore: number;
  onSwitchComplete: () => void;
}

const prefersReducedMotion =
  typeof window !== 'undefined' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const transition = prefersReducedMotion
  ? { duration: 0 }
  : { duration: 0.15, ease: 'easeOut' as const };

export function RepoSwitcher({
  currentRepo,
  healthScore,
  onSwitchComplete,
}: RepoSwitcherProps) {
  const [open, setOpen] = useState(false);
  const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
  const [isSwitching, setIsSwitching] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (isSwitching) return;
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setSelectedRepo(null);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open, isSwitching]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSwitching) {
        setOpen(false);
        setSelectedRepo(null);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, isSwitching]);

  useEffect(() => {
    if (open && !selectedRepo) {
      requestAnimationFrame(() => {
        const input = containerRef.current?.querySelector<HTMLInputElement>(
          'input[type="text"]',
        );
        input?.focus();
      });
    }
  }, [open, selectedRepo]);

  const handleRepoSelect = useCallback(
    (repo: string) => {
      if (repo === currentRepo) return;
      setSelectedRepo(repo);
    },
    [currentRepo],
  );

  const handleSwitchComplete = useCallback(() => {
    setIsSwitching(false);
    setOpen(false);
    setSelectedRepo(null);
    triggerRef.current?.focus();
    onSwitchComplete();
  }, [onSwitchComplete]);

  const handleCancel = useCallback(() => {
    setSelectedRepo(null);
  }, []);

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={cn(
          'group flex items-center gap-2 rounded-lg px-2.5 py-2 -ml-2 min-h-[44px]',
          'border border-transparent hover:border-edge hover:bg-surface-tertiary',
          'transition-all cursor-pointer',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
          'focus-visible:ring-offset-2 focus-visible:ring-offset-surface-primary',
          open && 'border-edge bg-surface-tertiary',
        )}
      >
        <span
          className={cn(
            'h-2 w-2 rounded-full shrink-0',
            healthScore >= 80
              ? 'bg-success'
              : healthScore >= 50
                ? 'bg-warning'
                : 'bg-danger',
            healthScore < 80 && 'animate-pulse',
          )}
          aria-label={`Health: ${healthScore}/100`}
        />
        <span className="text-xs text-content-secondary group-hover:text-content-primary transition-colors truncate max-w-[200px]">
          {currentRepo}
        </span>
        <ChevronDown
          className={cn(
            'h-3 w-3 text-content-tertiary group-hover:text-content-secondary transition-all',
            open && 'rotate-180',
          )}
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            aria-label="Switch repository"
            initial={{ opacity: 0, y: -4, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.95 }}
            transition={transition}
            className="absolute top-full left-0 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-edge bg-surface-secondary shadow-xl z-50"
          >
            <AnimatePresence mode="wait">
              {selectedRepo ? (
                <RepoSwitchConfirm
                  key="confirm"
                  currentRepo={currentRepo}
                  newRepo={selectedRepo}
                  onConfirm={handleSwitchComplete}
                  onCancel={handleCancel}
                  onSwitchingChange={setIsSwitching}
                />
              ) : (
                <motion.div
                  key="picker"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, x: -20 }}
                  transition={transition}
                  className="p-3"
                >
                  <div className="flex items-center gap-2 px-2 py-1.5 mb-2 rounded-md bg-accent/5 border border-accent/10">
                    <span className="h-1.5 w-1.5 rounded-full bg-accent" />
                    <span className="text-xs text-content-secondary truncate">
                      {currentRepo}
                    </span>
                    <span className="text-2xs text-accent ml-auto">Active</span>
                  </div>

                  <RepoPickerCombobox
                    value=""
                    onChange={handleRepoSelect}
                    embedded
                  />

                  <div className="border-t border-edge mt-3 pt-3 flex items-center gap-2 px-1">
                    <span className="text-2xs text-content-tertiary">
                      Free plan: 1 repo at a time
                    </span>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
