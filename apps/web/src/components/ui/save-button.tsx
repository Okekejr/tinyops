'use client';

import { motion, AnimatePresence } from 'framer-motion';
import { Check, Loader2, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type SaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

interface SaveButtonProps {
  status: SaveStatus;
  onSave: () => void;
  disabled?: boolean;
  label?: string;
  className?: string;
}

export function SaveButton({ status, onSave, disabled, label = 'Save Changes', className }: SaveButtonProps) {
  const isActive = status === 'dirty' || status === 'error';

  return (
    <Button
      onClick={onSave}
      disabled={disabled || status === 'idle' || status === 'saving' || status === 'saved'}
      size="md"
      className={cn(
        'transition-all duration-200',
        status === 'dirty' && 'shadow-[0_0_16px_-4px_rgb(var(--accent-raw,52_211_153)/0.4)]',
        status === 'saved' && 'bg-success/10 text-success border-success/20',
        status === 'error' && 'bg-danger/10 text-danger border-danger/20',
        status === 'idle' && 'opacity-40 cursor-not-allowed',
        className,
      )}
    >
      <AnimatePresence mode="wait" initial={false}>
        {status === 'saving' ? (
          <motion.span key="saving" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex items-center gap-1.5">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving...
          </motion.span>
        ) : status === 'saved' ? (
          <motion.span key="saved" initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} className="flex items-center gap-1.5">
            <Check className="h-3.5 w-3.5" /> Saved
          </motion.span>
        ) : status === 'error' ? (
          <motion.span key="error" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5" /> Failed. Retry?
          </motion.span>
        ) : (
          <motion.span key="default" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            {label}
          </motion.span>
        )}
      </AnimatePresence>
    </Button>
  );
}
