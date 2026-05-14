'use client';

import { AlertTriangle, AlertCircle, ArrowDown } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import type { PackCategory } from '@tinyops/shared';

interface Zone {
  category: PackCategory;
  label: string;
  healthStatus: string;
}

interface AttentionBannerProps {
  zones: Zone[];
}

export function AttentionBanner({ zones }: AttentionBannerProps) {
  const attentionZones = zones.filter(
    (z) => z.healthStatus === 'attention' || z.healthStatus === 'critical',
  );

  const pendingCount = (() => {
    if (typeof window === 'undefined') return 0;
    const saved = sessionStorage.getItem('tinyops_approvalCount');
    return saved ? Number(saved) : 0;
  })();

  const totalItems = attentionZones.length + (pendingCount > 0 ? 1 : 0);

  const handleJumpToFirst = () => {
    const firstAttention = document.querySelector('[data-zone-attention]');
    const firstPending = document.querySelector('[data-pending-actions]');
    const target = firstAttention || firstPending;
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  return (
    <AnimatePresence>
      {totalItems > 0 && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          className="col-span-full"
        >
          <div className={`flex items-center gap-3 rounded-xl px-4 py-3 ${
            attentionZones.some((z) => z.healthStatus === 'critical')
              ? 'border border-danger/30 bg-danger/5'
              : 'border border-warning/30 bg-warning/5'
          }`}>
            {attentionZones.some((z) => z.healthStatus === 'critical')
              ? <AlertCircle className="h-4 w-4 text-danger shrink-0" />
              : <AlertTriangle className="h-4 w-4 text-warning shrink-0" />
            }
            <span className="text-sm text-content-primary">
              {totalItems} {totalItems === 1 ? 'item needs' : 'items need'} your attention
            </span>
            <button
              onClick={handleJumpToFirst}
              className="ml-auto flex items-center gap-1 text-xs text-content-tertiary hover:text-content-secondary transition-colors"
            >
              Jump to first
              <ArrowDown className="h-3 w-3" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
