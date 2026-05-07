'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Lock, Activity, X, Mail } from 'lucide-react';

export function SecurityRecoverySteps() {
  const [dismissed, setDismissed] = useState(false);

  if (dismissed) return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="rounded-xl border border-edge bg-surface-secondary/30 p-5 relative"
    >
      <button
        onClick={() => setDismissed(true)}
        className="absolute top-3 right-3 text-content-tertiary hover:text-content-secondary transition-colors"
        aria-label="Dismiss recovery steps"
      >
        <X className="h-3.5 w-3.5" />
      </button>

      <h4 className="text-xs font-medium text-content-secondary uppercase tracking-wide mb-3">
        Recommended next steps
      </h4>

      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <div className="h-5 w-5 rounded-full bg-accent/20 flex items-center justify-center shrink-0">
            <Check className="h-3 w-3 text-accent" />
          </div>
          <span className="text-sm text-content-primary">Sessions signed out</span>
        </div>

        <div className="flex items-center gap-3">
          <div className="h-5 w-5 rounded-full bg-surface-tertiary flex items-center justify-center shrink-0">
            <Mail className="h-3 w-3 text-content-tertiary" />
          </div>
          <span className="text-sm text-content-secondary">Confirmation email sent to your address</span>
        </div>

        <div className="flex items-center gap-3">
          <div className="h-5 w-5 rounded-full bg-surface-tertiary flex items-center justify-center shrink-0">
            <Lock className="h-3 w-3 text-content-tertiary" />
          </div>
          <a href="/settings?tab=profile" className="text-sm text-accent hover:underline">
            Change your password
          </a>
        </div>

        <div className="flex items-center gap-3">
          <div className="h-5 w-5 rounded-full bg-surface-tertiary flex items-center justify-center shrink-0">
            <Activity className="h-3 w-3 text-content-tertiary" />
          </div>
          <a href="/settings?tab=security" className="text-sm text-accent hover:underline">
            Review your security activity
          </a>
        </div>
      </div>
    </motion.div>
  );
}
