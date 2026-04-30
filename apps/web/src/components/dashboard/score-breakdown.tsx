'use client';

import { useState, useCallback } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Copy, Check as CheckIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { PackCategory } from '@tinyops/shared';

interface Zone {
  category: PackCategory;
  label: string;
  packId: string;
  activated: boolean;
  healthStatus: string;
}

interface ScoreBreakdownProps {
  open: boolean;
  onClose: () => void;
  score: number;
  zones: Zone[];
  totalPacks: number;
}

const statusLabels: Record<string, string> = {
  healthy: 'Healthy',
  attention: 'Attention',
  critical: 'Critical',
  inactive: 'Inactive',
};

const statusColors: Record<string, string> = {
  healthy: 'text-success',
  attention: 'text-warning',
  critical: 'text-danger',
  inactive: 'text-content-tertiary',
};

const packActivationRoutes: Record<string, string> = {
  'pr-health': '/onboarding?pack=pr-health',
  'cost-guard': '/onboarding?pack=cost-guard',
  'deploy-safety': '/onboarding?pack=deploy-safety',
};

export function ScoreBreakdown({ open, onClose, score, zones, totalPacks }: ScoreBreakdownProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(() => {
    const statusList = zones
      .map((z) => `${z.label}: ${statusLabels[z.healthStatus] ?? z.healthStatus}`)
      .join(', ');
    const text = `TinyOps Protection: ${score}% — ${statusList}`;
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }, [score, zones]);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[var(--z-dialog-backdrop)] bg-black/50"
            onClick={onClose}
          />
          <div className="fixed inset-0 z-[var(--z-dialog)] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ type: 'spring', stiffness: 400, damping: 30 }}
              className="w-full max-w-sm rounded-2xl border border-edge bg-surface-secondary shadow-2xl"
            >
              <div className="flex items-center justify-between p-5 border-b border-edge/30">
                <div>
                  <h2 className="text-sm font-semibold text-content-primary">
                    Protection Score Breakdown
                  </h2>
                  <span className="text-2xl font-mono font-bold text-accent">{score}%</span>
                </div>
                <button
                  onClick={onClose}
                  className="text-content-tertiary hover:text-content-secondary transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="p-5">
                <p className="text-xs text-content-tertiary mb-4">
                  Your score reflects the breadth of your protection. It measures how many available packs are active and healthy.
                </p>

                <div className="space-y-2">
                  {zones.map((zone) => (
                    <div key={zone.packId}>
                      {zone.activated ? (
                        <div className="flex items-center justify-between py-1.5">
                          <span className="text-xs text-content-primary">{zone.label}</span>
                          <span className={cn('text-xs font-medium', statusColors[zone.healthStatus])}>
                            {statusLabels[zone.healthStatus]}
                          </span>
                        </div>
                      ) : (
                        <Link
                          href={packActivationRoutes[zone.packId] ?? '/onboarding'}
                          onClick={onClose}
                          className="flex items-center justify-between py-1.5 group"
                        >
                          <span className="text-xs text-content-tertiary group-hover:text-content-secondary transition-colors">
                            Enable {zone.label}
                          </span>
                          <span className="text-xs text-accent font-medium">
                            +{Math.round(100 / totalPacks)} pts
                          </span>
                        </Link>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end px-5 py-3 border-t border-edge/30">
                <button
                  onClick={handleCopy}
                  className="flex items-center gap-1.5 text-xs text-content-tertiary hover:text-content-secondary transition-colors"
                >
                  {copied ? (
                    <>
                      <CheckIcon className="h-3.5 w-3.5 text-success" />
                      Copied!
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy summary
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}
