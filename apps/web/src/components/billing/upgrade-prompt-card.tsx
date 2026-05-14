'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Zap, Loader2, ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { useUpgradeAnalytics } from '@/hooks/use-upgrade-analytics';

interface UpgradePromptCardProps {
  resource: 'rules' | 'repos' | 'integrations' | 'team';
  currentUsage: number;
  limit: number;
  nextTier: string;
  nextTierLimit: number | -1;
  trialAvailable?: boolean;
  onUpgrade: () => void;
  onStartTrial?: () => void;
  onDismiss: () => void;
  reassurance?: string;
  socialProof?: string;
}

const TITLES: Record<string, string> = {
  rules: 'More rules',
  repos: 'Multi-repo monitoring',
  integrations: 'All integrations',
  team: 'Team collaboration',
};

export function UpgradePromptCard({
  resource,
  currentUsage,
  limit,
  nextTier,
  nextTierLimit,
  trialAvailable,
  onUpgrade,
  onStartTrial,
  onDismiss,
  reassurance,
  socialProof,
}: UpgradePromptCardProps) {
  const [isRedirecting, setIsRedirecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<Element | null>(null);
  const shouldReduceMotion = useReducedMotion();
  const { track } = useUpgradeAnalytics();

  useEffect(() => {
    previousFocusRef.current = document.activeElement;
    containerRef.current?.focus();
    track({ type: 'upgrade_prompt_viewed', resource, location: window.location.pathname, plan: nextTier });
  }, []);  // eslint-disable-line react-hooks/exhaustive-deps

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      onDismiss();
      if (previousFocusRef.current instanceof HTMLElement) {
        previousFocusRef.current.focus();
      }
    }
  }, [onDismiss]);

  const handleUpgrade = async () => {
    setIsRedirecting(true);
    setError(null);
    track({ type: 'upgrade_prompt_clicked', resource, location: window.location.pathname, plan: nextTier });
    try {
      await onUpgrade();
    } catch {
      setError('Could not connect. Try again.');
      setIsRedirecting(false);
    }
  };

  const handleDismiss = () => {
    setDismissed(true);
    track({ type: 'upgrade_prompt_dismissed', resource, location: window.location.pathname, plan: nextTier });
    onDismiss();
    if (previousFocusRef.current instanceof HTMLElement) {
      previousFocusRef.current.focus();
    }
  };

  if (dismissed) {
    return (
      <div className="text-xs text-muted-foreground py-2">
        Limit reached.{' '}
        <button onClick={onUpgrade} className="text-indigo-400 hover:text-indigo-300 transition-colors">
          Upgrade
        </button>
        {' · '}
        <Link href="/settings?tab=billing" className="text-indigo-400 hover:text-indigo-300 transition-colors">
          Compare plans
        </Link>
      </div>
    );
  }

  return (
    <AnimatePresence>
      <motion.div
        ref={containerRef}
        role="region"
        aria-label="Plan limit reached — upgrade options"
        aria-live="polite"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0, y: -8 }}
        animate={shouldReduceMotion ? { opacity: 1 } : { opacity: 1, height: 'auto', y: 0 }}
        exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
        transition={{ duration: shouldReduceMotion ? 0 : 0.3, ease: [0.25, 0.46, 0.45, 0.94] }}
        className={cn(
          'rounded-lg border p-4 overflow-hidden',
          'bg-zinc-900/90 border-zinc-700/60',
          'bg-gradient-to-r from-indigo-500/5 to-purple-500/5',
          'dark:from-indigo-500/[0.07] dark:to-purple-500/[0.07]',
          isRedirecting && 'pointer-events-none',
        )}
      >
        <div className="flex items-start gap-3">
          <div className="mt-0.5 p-1.5 rounded-md bg-indigo-500/10">
            <Zap className="h-4 w-4 text-indigo-400" />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-sm font-medium">{TITLES[resource]}</h3>
            <p className="text-xs text-muted-foreground mt-1">
              Free plans include {limit}. Upgrade to {nextTier} for{' '}
              {nextTierLimit === -1 ? 'unlimited' : nextTierLimit}.
            </p>
            {socialProof && (
              <p className="text-xs text-muted-foreground/80 mt-1 italic">{socialProof}</p>
            )}

            <div
              className="mt-1 text-xs text-muted-foreground"
              aria-label={`${currentUsage} of ${limit} ${resource} used`}
            >
              {currentUsage}/{limit} used
            </div>

            {error && (
              <div className="mt-2 text-xs text-red-400 flex items-center gap-1.5">
                <span>{error}</span>
                <button
                  onClick={handleUpgrade}
                  className="text-indigo-400 hover:text-indigo-300 underline"
                >
                  Retry
                </button>
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                onClick={handleUpgrade}
                disabled={isRedirecting}
                className="shimmer-btn relative overflow-hidden inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-indigo-600 hover:bg-indigo-500 text-white transition-colors min-h-[36px]"
              >
                {isRedirecting ? (
                  <>
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Opening checkout...
                  </>
                ) : (
                  `Upgrade to ${nextTier}`
                )}
              </button>

              {trialAvailable && onStartTrial && (
                <button
                  onClick={onStartTrial}
                  disabled={isRedirecting}
                  className="text-xs text-indigo-400 hover:text-indigo-300 transition-colors min-h-[44px] px-2"
                >
                  Try Pro free for 14 days — no card needed
                </button>
              )}

              <Link
                href="/settings?tab=billing"
                className="text-xs text-muted-foreground hover:text-foreground transition-colors inline-flex items-center gap-1"
              >
                Compare all plans
                <ExternalLink className="h-2.5 w-2.5" />
              </Link>
            </div>

            {reassurance && (
              <p className="text-xs text-muted-foreground/80 mt-2">{reassurance}</p>
            )}

            <button
              onClick={handleDismiss}
              className="mt-2 text-xs text-muted-foreground hover:text-foreground transition-colors min-h-[44px] px-2"
              aria-label="Dismiss upgrade prompt"
            >
              Not now
            </button>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
