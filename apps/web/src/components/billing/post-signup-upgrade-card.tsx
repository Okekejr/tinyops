'use client';

import { motion } from 'framer-motion';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface PostSignupUpgradeCardProps {
  suggestedPlan: 'pro' | 'team' | 'business';
  onDismiss: () => void;
  onUpgrade: () => void;
}

export function PostSignupUpgradeCard({ suggestedPlan, onDismiss, onUpgrade }: PostSignupUpgradeCardProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.3, delay: 0.5 }}
      className="mb-6 p-4 rounded-lg bg-gradient-to-r from-indigo-500/5 to-purple-500/5 border border-indigo-500/10"
    >
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm font-medium text-content-primary">Unlock more with {suggestedPlan}</p>
          <p className="text-xs text-content-tertiary mt-1">
            You were checking out {suggestedPlan}. Ready to unlock faster checks, more repos, and all integrations?
          </p>
        </div>
        <button onClick={onDismiss} className="text-content-tertiary hover:text-content-primary p-1">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <Button size="sm" onClick={onUpgrade}>
          Upgrade to {suggestedPlan}
        </Button>
        <button onClick={onDismiss} className="text-xs text-content-tertiary hover:text-content-secondary min-h-[44px] px-2">
          Maybe later
        </button>
      </div>
    </motion.div>
  );
}
