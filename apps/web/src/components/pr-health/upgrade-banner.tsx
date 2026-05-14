'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { timing } from '@/components/ui/motion';

interface UpgradeBannerProps {
  activatedAt: string | null;
  repo: string | null;
  onUpgradeClick: () => void;
}

const DISMISS_KEY = 'tinyops:pr-health:upgrade-dismissed';
const DISMISS_DAYS = 7;

export function UpgradeBanner({ activatedAt, repo, onUpgradeClick }: UpgradeBannerProps) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!activatedAt) return;

    const dismissed = localStorage.getItem(DISMISS_KEY);
    if (dismissed) {
      const dismissedAt = new Date(dismissed).getTime();
      if (Date.now() - dismissedAt < DISMISS_DAYS * 86400000) return;
    }

    const daysSinceActivation = (Date.now() - new Date(activatedAt).getTime()) / 86400000;
    if (daysSinceActivation >= 7) {
      setVisible(true);
    }
  }, [activatedAt]);

  const handleDismiss = () => {
    localStorage.setItem(DISMISS_KEY, new Date().toISOString());
    setVisible(false);
  };

  const repoName = repo?.split('/').pop() ?? repo ?? '';

  return (
    <AnimatePresence>
      {visible && repo && (
        <motion.div
          key="upgrade-banner"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4, transition: timing.exit }}
          transition={timing.enter}
          className="rounded-xl border border-accent/10 bg-gradient-to-r from-accent/5 to-transparent p-5"
        >
          <div className="flex items-start gap-4">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent/10 shrink-0">
              <Sparkles className="h-4 w-4 text-accent" />
            </div>
            <div className="flex-1">
              <p className="text-sm font-medium text-content-primary mb-1">
                Protect more repos
              </p>
              <p className="text-xs text-content-tertiary mb-3">
                You&apos;re monitoring {repoName}. Add more repos to get full team visibility.
              </p>
              <div className="flex items-center gap-3">
                <Button size="sm" onClick={onUpgradeClick}>
                  Add Another Repo
                </Button>
                <button
                  onClick={handleDismiss}
                  className="text-xs text-content-tertiary hover:text-content-secondary transition-colors"
                >
                  Maybe Later
                </button>
              </div>
            </div>
            <button
              onClick={handleDismiss}
              className="text-content-tertiary hover:text-content-secondary transition-colors shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
