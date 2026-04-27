'use client';

import { motion } from 'framer-motion';
import { ShieldCheck, Clock, AlertTriangle, FileWarning, TestTubeDiagonal } from 'lucide-react';
import { PR_HEALTH_RULES } from '@tinyops/shared';

const ruleIcons: Record<string, typeof ShieldCheck> = {
  stalePr: Clock,
  oversizedPr: FileWarning,
  missingTests: TestTubeDiagonal,
  reviewSla: AlertTriangle,
  riskyMerge: AlertTriangle,
};

export function PackPreview() {
  const rules = Object.entries(PR_HEALTH_RULES);

  return (
    <div className="flex flex-wrap gap-2">
      {rules.map(([key, rule], i) => {
        const Icon = ruleIcons[key] ?? ShieldCheck;
        const isLive = rule.status === 'live';

        return (
          <motion.div
            key={key}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.06, duration: 0.25 }}
            className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
              isLive
                ? 'border-edge bg-surface-tertiary text-content-secondary'
                : 'border-edge/50 bg-surface-secondary/30 text-content-tertiary'
            }`}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span>{rule.name}</span>
            {rule.defaultThreshold !== null && rule.unit && (
              <span className="text-content-tertiary">
                &gt;{rule.defaultThreshold}{rule.unit === 'days' ? 'd' : rule.unit === 'lines' ? ' LOC' : 'h'}
              </span>
            )}
            {!isLive && (
              <>
                <span className="inline-flex items-center gap-1 rounded-full bg-surface-tertiary px-1.5 py-0.5 text-2xs text-content-tertiary">
                  <Clock className="h-2.5 w-2.5" /> Soon
                </span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    localStorage.setItem(`tinyops:notify-${key}`, 'true');
                    (e.target as HTMLButtonElement).textContent = 'Subscribed';
                    (e.target as HTMLButtonElement).disabled = true;
                  }}
                  className="text-2xs text-accent hover:text-accent-muted transition-colors"
                >
                  Notify me
                </button>
              </>
            )}
          </motion.div>
        );
      })}
    </div>
  );
}
