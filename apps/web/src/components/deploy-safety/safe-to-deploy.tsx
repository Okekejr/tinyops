'use client';

import { useState, type ReactNode } from 'react';
import { ShieldCheck, AlertTriangle, XCircle, ChevronDown } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { formatRelativeTime } from '@/lib/format-relative-time';
import { StatusPulse } from '@/components/ui/status-pulse';

interface SafeToDeployProps {
  safetyStatus: 'safe' | 'caution' | 'warning';
  reasons: string[];
  lastDeployAt: string | null;
  lastDeployStatus: string | null;
  timezone?: string;
  verifiedAt?: string | null;
  degraded?: boolean;
  ciStatus?: 'success' | 'failure' | 'pending' | 'unknown';
  latestDeployUrl?: string | null;
  vercelConnected?: boolean;
  children?: ReactNode;
}

const statusConfig = {
  safe: {
    icon: ShieldCheck,
    title: 'Safe to deploy',
    borderColor: 'border-success/30',
    gradientFrom: 'from-success/5',
    radialGlow: 'rgba(16,185,129,0.08)',
    iconBg: 'bg-success/10',
    iconColor: 'text-success',
  },
  caution: {
    icon: AlertTriangle,
    title: 'Deploy with caution',
    borderColor: 'border-warning/30',
    gradientFrom: 'from-warning/5',
    radialGlow: 'rgba(245,158,11,0.08)',
    iconBg: 'bg-warning/10',
    iconColor: 'text-warning',
  },
  warning: {
    icon: XCircle,
    title: 'Hold off on deploying',
    borderColor: 'border-danger/30',
    gradientFrom: 'from-danger/5',
    radialGlow: 'rgba(239,68,68,0.08)',
    iconBg: 'bg-danger/10',
    iconColor: 'text-danger',
  },
} as const;

const ciStatusConfig = {
  success: { pulseStatus: 'active' as const, label: 'CI passing' },
  failure: { pulseStatus: 'critical' as const, label: 'CI failing' },
  pending: { pulseStatus: 'warning' as const, label: 'CI running' },
} as const;

export function SafeToDeployBanner({
  safetyStatus,
  reasons,
  lastDeployAt,
  lastDeployStatus,
  timezone,
  verifiedAt,
  degraded,
  ciStatus,
  latestDeployUrl,
  vercelConnected,
  children,
}: SafeToDeployProps) {
  const [showWhy, setShowWhy] = useState(false);
  const shouldReduceMotion = useReducedMotion();
  const config = statusConfig[safetyStatus];
  const Icon = config.icon;

  const subtitle = [
    lastDeployAt ? `Last deploy: ${formatRelativeTime(lastDeployAt)}${lastDeployStatus ? `, ${lastDeployStatus}` : ''}.` : null,
    verifiedAt ? `Verified ${formatRelativeTime(verifiedAt)}.` : null,
  ].filter(Boolean).join(' ');

  const ciConfig = ciStatus && ciStatus !== 'unknown' ? ciStatusConfig[ciStatus] : null;

  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-2xl border p-6',
        config.borderColor,
        `bg-gradient-to-r ${config.gradientFrom} to-transparent`,
      )}
    >
      <div
        className="absolute inset-0"
        style={{ background: `radial-gradient(ellipse at left, ${config.radialGlow}, transparent)` }}
      />
      <div className="relative">
        <div className="flex items-start gap-4">
          <div className={cn('h-12 w-12 rounded-full flex items-center justify-center shrink-0', config.iconBg)}>
            <Icon className={cn('h-6 w-6', config.iconColor)} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-lg font-semibold text-content-primary">{config.title}</p>
            <div className="flex items-center gap-3 mt-0.5 flex-wrap">
              {subtitle && (
                <p className="text-sm text-content-secondary">{subtitle}</p>
              )}
              <AnimatePresence mode="wait">
                {ciConfig && (
                  <motion.div
                    key={ciConfig.label}
                    initial={shouldReduceMotion ? false : { opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.15 }}
                  >
                    <StatusPulse status={ciConfig.pulseStatus} label={ciConfig.label} />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            {vercelConnected && latestDeployUrl && (
              <a
                href={`https://${latestDeployUrl}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-accent hover:text-accent-hover transition-colors mt-0.5 inline-block"
              >
                {latestDeployUrl}
              </a>
            )}
            {degraded && (
              <p className="text-xs text-warning mt-1">Some safety checks unavailable.</p>
            )}
          </div>
          {children}
        </div>

        {reasons.length > 0 && (
          <div className="mt-3 ml-16 space-y-1">
            {reasons.map((reason, i) => (
              <p key={i} className="text-xs text-content-secondary">• {reason}</p>
            ))}
          </div>
        )}

        <button
          onClick={() => setShowWhy(!showWhy)}
          className="mt-3 ml-16 flex items-center gap-1 text-xs text-content-tertiary hover:text-content-secondary transition-colors"
        >
          Why this status?
          <ChevronDown className={cn('h-3 w-3 transition-transform', showWhy && 'rotate-180')} />
        </button>

        {showWhy && (
          <div className="mt-2 ml-16 rounded-lg bg-surface-secondary/50 px-3 py-2 text-xs text-content-tertiary">
            <p>Based on: {reasons.length > 0 ? reasons.join('. ') + '.' : 'All checks passing.'}</p>
            {timezone && <p className="mt-0.5">Timezone: {timezone}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
