'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Info } from 'lucide-react';

interface QuickStartContextProps {
  activePacks: number;
}

const DISMISS_KEY = 'tinyops_quickstart_dismissed';

export function QuickStartContext({ activePacks }: QuickStartContextProps) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const path = sessionStorage.getItem('tinyops_onboarding_path');
    const dismissed = localStorage.getItem(DISMISS_KEY);
    if (path === 'quick-start' && activePacks <= 1 && !dismissed) {
      setVisible(true);
    }
  }, [activePacks]);

  const handleDismiss = () => {
    localStorage.setItem(DISMISS_KEY, 'true');
    setVisible(false);
  };

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          className="col-span-full"
        >
          <div className="rounded-xl border border-edge bg-surface-secondary p-4">
            <div className="flex items-start gap-3">
              <Info className="h-4 w-4 text-accent shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-content-primary mb-2">
                  Quick start configured your defaults
                </p>
                <ul className="text-xs text-content-secondary space-y-1 list-disc pl-4">
                  <li>Default policies applied to your connected repositories</li>
                  <li>PR Health monitoring is active</li>
                  <li>Customize rules and add more packs from the sidebar</li>
                </ul>
                <button
                  onClick={handleDismiss}
                  className="text-xs text-accent hover:text-accent-muted transition-colors mt-2"
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
