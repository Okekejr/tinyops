'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Users, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { timing } from '@/components/ui/motion';
import type { Finding } from '@/lib/pr-health';

interface TeamInvitePromptProps {
  activatedAt: string | null;
  findings: Finding[];
}

const DISMISS_KEY = 'tinyops:pr-health:team-invite-dismissed';
const DISMISS_DAYS = 14;
const MIN_AUTHORS = 3;
const MIN_ACTIVATION_DAYS = 14;

export function TeamInvitePrompt({ activatedAt, findings }: TeamInvitePromptProps) {
  const [visible, setVisible] = useState(false);
  const [authors, setAuthors] = useState<string[]>([]);

  useEffect(() => {
    if (!activatedAt) return;

    const dismissed = localStorage.getItem(DISMISS_KEY);
    if (dismissed) {
      const dismissedAt = new Date(dismissed).getTime();
      if (Date.now() - dismissedAt < DISMISS_DAYS * 86400000) return;
    }

    const daysSince = (Date.now() - new Date(activatedAt).getTime()) / 86400000;
    if (daysSince < MIN_ACTIVATION_DAYS) return;

    const uniqueAuthors = [...new Set(findings.map((f) => f.author).filter(Boolean))];
    if (uniqueAuthors.length >= MIN_AUTHORS) {
      setAuthors(uniqueAuthors.slice(0, 3));
      setVisible(true);
    }
  }, [activatedAt, findings]);

  const handleDismiss = () => {
    localStorage.setItem(DISMISS_KEY, new Date().toISOString());
    setVisible(false);
  };

  const authorList = authors.map((a) => `@${a}`).join(', ');

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="team-invite-prompt"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4, transition: timing.exit }}
          transition={timing.enter}
          className="rounded-xl border border-edge bg-surface-secondary/50 p-5"
        >
          <div className="flex items-start gap-4">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent/10 shrink-0">
              <Users className="h-4 w-4 text-accent" />
            </div>
            <div className="flex-1">
              <p className="text-sm font-medium text-content-primary mb-1">
                Your team has {authors.length}+ active contributors
              </p>
              <p className="text-xs text-content-tertiary mb-3">
                Invite {authorList} to TinyOps so they can see their PR health and respond to alerts directly.
              </p>
              <div className="flex items-center gap-3">
                <Button size="sm">
                  Invite Team Members
                </Button>
                <button
                  onClick={handleDismiss}
                  className="text-xs text-content-tertiary hover:text-content-secondary transition-colors"
                >
                  Not Now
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
