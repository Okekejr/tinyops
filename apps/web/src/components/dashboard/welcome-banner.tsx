'use client';

import { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

interface WelcomeBannerProps {
  variant?: 'grid' | 'empty';
}

const messages: Record<string, string> = {
  pack: 'Your protection is now active. We are monitoring your repositories.',
  'quick-start': 'Quick start activated default policies. You can customize these anytime from Settings.',
  scan: 'Organization scan complete. Your findings are ready for review.',
  skip: 'Welcome to TinyOps. Pick a protection pack below to get started.',
};

export function WelcomeBanner({ variant = 'grid' }: WelcomeBannerProps) {
  const [visible, setVisible] = useState(false);
  const [message, setMessage] = useState('');
  const [path, setPath] = useState('');

  useEffect(() => {
    const flag = sessionStorage.getItem('tinyops_just_onboarded');
    const onboardPath = sessionStorage.getItem('tinyops_onboarding_path') ?? '';

    if (flag === 'true' || onboardPath) {
      setPath(onboardPath);

      if (variant === 'empty' && onboardPath === 'skip') {
        setMessage(messages.skip);
        setVisible(true);
      } else if (variant === 'grid' && onboardPath !== 'skip') {
        setMessage(messages[onboardPath] ?? messages.pack);
        setVisible(true);
      }
    }
  }, [variant]);

  const isSkip = path === 'skip';

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8, height: 0 }}
          transition={{ duration: 0.2 }}
          className="rounded-xl border border-accent/20 bg-accent/5 px-4 py-3 mb-4"
        >
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-content-primary">{message}</p>
            {!isSkip && (
              <button
                onClick={() => setVisible(false)}
                className="shrink-0 text-content-tertiary hover:text-content-secondary transition-colors"
                aria-label="Dismiss"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
