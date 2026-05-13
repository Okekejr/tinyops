'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { RepoPickerCombobox } from '@/components/rule-builder/repo-picker';
import { RepoSwitchConfirm } from './repo-switch-confirm';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api-client';
import { PLAN_LIMITS } from '@tinyops/shared';
import { InlineError } from '@/components/ui/inline-error';
import type { SwitchStatusResponse } from '@tinyops/shared';

interface RepoSwitcherProps {
  currentRepo: string;
  healthScore: number | null;
  monitoringBroken?: boolean;
  onSwitchComplete: () => void;
  onUpgradeClick?: () => void;
  onNavigateToRecovery?: () => void;
  disabled?: boolean;
  disabledTooltip?: string;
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
  monitoringBroken,
  onSwitchComplete,
  onUpgradeClick,
  onNavigateToRecovery,
  disabled,
  disabledTooltip,
}: RepoSwitcherProps) {
  const [open, setOpen] = useState(false);
  const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
  const [showRepoPickerOverride, setShowRepoPickerOverride] = useState(false);
  const [isSwitching, setIsSwitching] = useState(false);
  const [dotState, setDotState] = useState<'normal' | 'transitioning'>('normal');
  const [cooldownMs, setCooldownMs] = useState(0);
  const [cooldownChecked, setCooldownChecked] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const [statusError, setStatusError] = useState(false);
  const [statusRetrying, setStatusRetrying] = useState(false);

  const checkSwitchStatus = useCallback(() => {
    apiClient.getPrSwitchStatus().then((s) => {
      if (s.status === 'running' && s.targetRepo) {
        setSelectedRepo(s.targetRepo);
        setIsSwitching(true);
        setDotState('transitioning');
        setOpen(true);
      }
      setStatusError(false);
    }).catch(() => {
      setStatusError(true);
    });
  }, []);

  // Check on mount (for resume-on-return behavior)
  useEffect(() => { checkSwitchStatus(); }, [checkSwitchStatus]);

  // Recheck when popover opens (clears stale errors, catches fresh state)
  useEffect(() => {
    if (open) checkSwitchStatus();
  }, [open, checkSwitchStatus]);

  // Cooldown check when popover opens
  useEffect(() => {
    if (!open) { setCooldownChecked(false); return; }
    apiClient.getPrSwitchCooldown().then((res) => {
      setCooldownMs(res.active ? res.remainingMs : 0);
      setCooldownChecked(true);
    }).catch(() => {
      setCooldownMs(0);
      setCooldownChecked(true);
      // intentional: cooldown is a guard, not critical data — defaulting to 0 lets the user proceed
    });
  }, [open]);

  // Countdown timer
  useEffect(() => {
    if (cooldownMs <= 0) return;
    const timer = setInterval(() => {
      setCooldownMs((prev) => {
        const next = prev - 1000;
        return next <= 0 ? 0 : next;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownMs > 0]);

  // Click-outside — suppressed during switching phase
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (isSwitching) return;
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setSelectedRepo(null);
        setShowRepoPickerOverride(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open, isSwitching]);

  // Escape key — during switching, triggers cancel/close instead of being suppressed
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (isSwitching) {
        // Let the switch-confirm component handle the cancel/close via its own buttons
        // Don't close the popover — just prevent default
        e.preventDefault();
        return;
      }
      setOpen(false);
      setSelectedRepo(null);
      setShowRepoPickerOverride(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, isSwitching]);

  // Cmd+Shift+R shortcut now handled by GlobalRepoSwitcher (global-repo-switcher.tsx)

  // Focus management: auto-focus search input when popover opens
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

  // Focus trap during switching phase
  useEffect(() => {
    if (!isSwitching || !open) return;
    const dialog = containerRef.current?.querySelector<HTMLElement>('[role="dialog"]');
    if (!dialog) return;

    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const focusable = dialog.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [isSwitching, open]);

  // Body scroll lock on mobile
  useEffect(() => {
    if (!open) return;
    const isMobile = window.innerWidth < 640;
    if (!isMobile) return;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = ''; };
  }, [open]);

  // Popover vertical overflow detection
  useEffect(() => {
    if (!open || !containerRef.current) return;
    requestAnimationFrame(() => {
      const trigger = containerRef.current?.getBoundingClientRect();
      const popover = containerRef.current?.querySelector<HTMLElement>('[role="dialog"]');
      if (!trigger || !popover) return;
      const popoverHeight = popover.offsetHeight;
      if (trigger.bottom + popoverHeight + 8 > window.innerHeight) {
        popover.style.top = 'auto';
        popover.style.bottom = '100%';
        popover.style.marginTop = '0';
        popover.style.marginBottom = '0.5rem';
      }
    });
  }, [open, selectedRepo]);

  const handleRepoSelect = useCallback(
    (repo: string) => {
      if (repo === currentRepo) return;
      if (cooldownMs > 0) return;
      setSelectedRepo(repo);
    },
    [currentRepo, cooldownMs],
  );

  const handleSwitchComplete = useCallback(() => {
    setIsSwitching(false);
    // Repo Pulse: transition health dot to gray before refreshing
    setDotState('transitioning');
    setOpen(false);
    setSelectedRepo(null);
    triggerRef.current?.focus();
    onSwitchComplete();
    // Track for Phase 2 demand validation
    try {
      localStorage.setItem('tinyops:last-repo-switch', new Date().toISOString());
      const count = parseInt(localStorage.getItem('tinyops:repo-switch-count') || '0', 10);
      localStorage.setItem('tinyops:repo-switch-count', String(count + 1));
    } catch {
      // localStorage unavailable (private browsing, quota exceeded)
    }
    setTimeout(() => setDotState('normal'), 1500);
  }, [onSwitchComplete]);

  const handleCancel = useCallback(() => {
    setSelectedRepo(null);
    setShowRepoPickerOverride(false);
  }, []);

  const healthDotColor =
    monitoringBroken
      ? 'bg-danger'
      : dotState === 'transitioning' || healthScore === null
        ? 'bg-content-tertiary'
        : healthScore >= 80
          ? 'bg-success'
          : healthScore >= 50
            ? 'bg-warning'
            : 'bg-danger';

  const healthDotPulse = prefersReducedMotion
    ? ''
    : monitoringBroken
      ? 'animate-danger-pulse'
      : dotState === 'transitioning'
        ? 'animate-pulse'
        : healthScore !== null && healthScore < 80
          ? 'animate-pulse'
          : '';

  const healthDotLabel = monitoringBroken
    ? 'Monitoring broken — click to fix'
    : healthScore === null
      ? 'Loading health score'
      : `Health: ${healthScore}/100`;

  if (disabled) {
    return (
      <div className="relative">
        <div
          className="flex items-center gap-2 rounded-lg px-2.5 py-2 -ml-2 min-h-[44px] opacity-60"
          title={disabledTooltip}
        >
          <span
            className={cn('h-2 w-2 rounded-full shrink-0 transition-colors duration-300', healthDotColor, healthDotPulse)}
            aria-label={healthDotLabel}
            title={healthDotLabel}
          />
          <span className="text-xs text-content-secondary truncate max-w-[200px]">
            {currentRepo}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        onClick={() => !isSwitching && setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-disabled={isSwitching}
        className={cn(
          'group flex items-center gap-2 rounded-lg px-2.5 py-2 -ml-2 min-h-[44px]',
          'border border-transparent hover:border-edge hover:bg-surface-tertiary',
          'transition-all cursor-pointer',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
          'focus-visible:ring-offset-2 focus-visible:ring-offset-surface-primary',
          open && 'border-edge bg-surface-tertiary',
          isSwitching && 'opacity-50 pointer-events-none',
        )}
      >
        <span
          className={cn('h-2 w-2 rounded-full shrink-0 transition-colors duration-300', healthDotColor, healthDotPulse)}
          aria-label={healthDotLabel}
          title={healthDotLabel}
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
            layout
            initial={{ opacity: 0, y: -4, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.95 }}
            transition={transition}
            className="absolute top-full left-0 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-edge bg-surface-secondary shadow-xl z-50 overflow-hidden"
          >
            <InlineError
              visible={statusError}
              compact
              message="Couldn't check switch status"
              retrying={statusRetrying}
              onRetry={() => {
                setStatusRetrying(true);
                apiClient.getPrSwitchStatus().then((s) => {
                  if (s.status === 'running' && s.targetRepo) {
                    setSelectedRepo(s.targetRepo);
                    setIsSwitching(true);
                    setDotState('transitioning');
                  }
                  setStatusError(false);
                }).catch(() => setStatusError(true))
                  .finally(() => setStatusRetrying(false));
              }}
            />
            <AnimatePresence mode="wait">
              {monitoringBroken && !showRepoPickerOverride && !selectedRepo ? (
                <motion.div
                  key="recovery"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, x: -20 }}
                  transition={transition}
                  className="p-4 space-y-3"
                >
                  <div className="flex items-start gap-3">
                    <span className="relative flex h-2 w-2 shrink-0 mt-1.5">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-danger opacity-75" />
                      <span className="relative inline-flex h-2 w-2 rounded-full bg-danger" />
                    </span>
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-content-primary">Monitoring interrupted</p>
                      <p className="text-xs text-content-tertiary">
                        The last repo switch failed and monitoring could not be restored.
                      </p>
                    </div>
                  </div>
                  <Button size="sm" className="w-full" onClick={() => { setOpen(false); onNavigateToRecovery?.(); }}>
                    Re-activate monitoring
                  </Button>
                  <button
                    onClick={() => setShowRepoPickerOverride(true)}
                    className="w-full text-center text-2xs text-content-tertiary hover:text-content-secondary transition-colors"
                  >
                    Or pick a different repo
                  </button>
                </motion.div>
              ) : selectedRepo ? (
                <RepoSwitchConfirm
                  key="confirm"
                  currentRepo={currentRepo}
                  newRepo={selectedRepo}
                  onConfirm={handleSwitchComplete}
                  onCancel={handleCancel}
                  onSwitchingChange={setIsSwitching}
                  onNavigateToRecovery={() => { setOpen(false); onNavigateToRecovery?.(); }}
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

                  <div className={cooldownMs > 0 ? 'opacity-50 pointer-events-none' : ''}>
                    <RepoPickerCombobox
                      value=""
                      onChange={handleRepoSelect}
                      embedded
                    />
                  </div>

                  <div className="border-t border-edge mt-3 pt-3 flex items-center gap-2 px-1">
                    {cooldownMs > 0 && (
                      <span className="text-2xs text-warning">
                        Switch again in {Math.ceil(cooldownMs / 1000)}s
                      </span>
                    )}
                    {!cooldownMs && (
                      <span className="text-2xs text-content-tertiary">
                        Free plan: {PLAN_LIMITS.free.maxProtectedRepos} repo at a time
                      </span>
                    )}
                    {onUpgradeClick && (
                      <button
                        onClick={() => { setOpen(false); onUpgradeClick(); }}
                        className="text-2xs text-accent hover:text-accent-muted ml-auto transition-colors"
                      >
                        Upgrade
                      </button>
                    )}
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
