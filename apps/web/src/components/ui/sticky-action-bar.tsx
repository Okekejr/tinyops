'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { useSidebar } from '@/contexts/sidebar-context';
import { cn } from '@/lib/utils';

interface StickyActionBarProps {
  children: React.ReactNode;
  visible: boolean;
}

export function StickyActionBar({ children, visible }: StickyActionBarProps) {
  const { collapsed } = useSidebar();

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 20 }}
          className={cn(
            'fixed bottom-0 right-0 border-t border-edge bg-surface-primary/95 backdrop-blur-sm px-6 py-4 flex items-center justify-between z-20',
            'transition-[left] duration-200 ease-in-out',
            collapsed ? 'lg:left-12' : 'lg:left-[240px]',
            'max-lg:left-0',
          )}
          role="region"
          aria-label="Unsaved changes"
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
