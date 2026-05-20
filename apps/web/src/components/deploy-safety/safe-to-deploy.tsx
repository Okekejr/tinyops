'use client';

import { useState, type ReactNode } from 'react';
import { ShieldCheck, AlertTriangle, XCircle, ChevronDown, Check, Clock } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { formatRelative } from '@/lib/format-time';
import { StatusPulse } from '@/components/ui/status-pulse';
import { InlineStatusBanner } from '@/components/ui/status-banner';

export interface HealthCheckStatus {
  status: 'healthy' | 'unhealthy' | 'checking' | 'skipped' | 'not_configured';
  lastCheckedAt: string | null;
  lastHealthyAt: string | null;
  responseTimeMs: number | null;
  statusCode: number | null;
  endpoint: string | null;
  failureReason?: string;
}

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
  healthCheck?: HealthCheckStatus | null;
  onRollback?: () => void;
  onManualCheck?: () => void;
  vercelDeployUrl?: string | null;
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

function HealthCheckPill({ healthCheck, onToggleDetails, detailsOpen, onManualCheck }: {
  healthCheck: HealthCheckStatus | null;
  onToggleDetails: () => void;
  detailsOpen: boolean;
  onManualCheck?: () => void;
}) {
  if (!healthCheck) return null;

  if (healthCheck.status === 'not_configured') {
    return (
      <a
        href="/deploy-safety/settings"
        className="flex items-center gap-1.5 rounded-md bg-surface-tertiary/30 px-2.5 py-1.5 text-xs text-content-tertiary hover:text-accent transition-colors"
      >
        Set up health checks
      </a>
    );
  }

  const statusMap = {
    healthy: { pulse: 'active' as const, label: 'Health: passing', color: 'text-success' },
    unhealthy: { pulse: 'critical' as const, label: 'Health: failing', color: 'text-danger' },
    checking: { pulse: 'warning' as const, label: 'Health: checking...', color: 'text-warning' },
    skipped: { pulse: 'inactive' as const, label: 'Health: not checked', color: 'text-content-tertiary' },
  } as const;

  const config = statusMap[healthCheck.status];
  const hasDetails = healthCheck.status === 'unhealthy' || healthCheck.status === 'skipped';

  return (
    <div aria-live="polite" aria-atomic="true">
      <button
        onClick={hasDetails ? onToggleDetails : undefined}
        aria-expanded={hasDetails ? detailsOpen : undefined}
        disabled={!hasDetails}
        className="flex items-center gap-1.5 rounded-md bg-surface-tertiary/50 px-2.5 py-1.5 disabled:cursor-default hover:bg-surface-tertiary/70 transition-colors"
      >
        <StatusPulse status={config.pulse} />
        <span className={`text-xs ${config.color}`}>{config.label}</span>
        {healthCheck.status === 'healthy' && healthCheck.lastCheckedAt && (
          <span className="inline-flex items-center gap-1 text-2xs text-content-tertiary ml-1">
            <Check className="h-2.5 w-2.5 text-success" />
            Verified {formatRelative(healthCheck.lastCheckedAt)}
          </span>
        )}
        {healthCheck.status === 'checking' && healthCheck.lastCheckedAt && (
          <span className="inline-flex items-center gap-1 text-2xs text-warning ml-1">
            <Clock className="h-2.5 w-2.5" />
            Stale — last verified {formatRelative(healthCheck.lastCheckedAt)}
            {onManualCheck && (
              <button
                onClick={(e) => { e.stopPropagation(); onManualCheck(); }}
                className="text-accent hover:text-accent-hover ml-1 underline"
              >
                Check now
              </button>
            )}
          </span>
        )}
        {hasDetails && <ChevronDown className={cn('w-3 h-3 text-content-tertiary transition-transform', detailsOpen && 'rotate-180')} />}
      </button>
    </div>
  );
}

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
  healthCheck,
  onRollback,
  onManualCheck,
  vercelDeployUrl,
  children,
}: SafeToDeployProps) {
  const [showWhy, setShowWhy] = useState(false);
  const [healthDetailsOpen, setHealthDetailsOpen] = useState(false);
  const shouldReduceMotion = useReducedMotion();
  const config = statusConfig[safetyStatus];
  const Icon = config.icon;

  const subtitle = [
    lastDeployAt ? `Last deploy: ${formatRelative(lastDeployAt)}${lastDeployStatus ? `, ${lastDeployStatus}` : ''}.` : null,
    verifiedAt ? `Verified ${formatRelative(verifiedAt)}.` : null,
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
              <HealthCheckPill
                healthCheck={healthCheck ?? null}
                onToggleDetails={() => setHealthDetailsOpen((o) => !o)}
                detailsOpen={healthDetailsOpen}
                onManualCheck={onManualCheck}
              />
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

        {(healthCheck?.status === 'unhealthy' || healthCheck?.status === 'skipped') && healthDetailsOpen && (
          <div className="mt-3 ml-16 rounded-lg bg-surface-tertiary/30 border border-edge/50 p-4 space-y-2">
            {healthCheck.endpoint && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-content-tertiary">Endpoint:</span>
                <code className="text-xs font-mono text-content-secondary truncate">{healthCheck.endpoint}</code>
              </div>
            )}
            {healthCheck.statusCode && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-content-tertiary">Status:</span>
                <span className="text-xs text-content-secondary">{healthCheck.statusCode}</span>
              </div>
            )}
            {healthCheck.lastHealthyAt && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-content-tertiary">Last healthy:</span>
                <span className="text-xs text-content-secondary">{formatRelative(healthCheck.lastHealthyAt)}</span>
              </div>
            )}

            {healthCheck.status === 'skipped' && (
              <InlineStatusBanner
                severity="degraded"
                title="Post-deploy health check did not run"
                detail="This does NOT mean your deploy failed. It means our automatic verification did not run. You can check manually below."
                dismissKey={`health-skipped:${healthCheck.endpoint}`}
                dismissTtlMs={3600000}
                actions={[
                  ...(healthCheck.endpoint ? [{ label: 'Check my site now', href: healthCheck.endpoint }] : []),
                  { label: 'Configure health checks', href: '/deploy-safety/settings' },
                ]}
              />
            )}

            {healthCheck.status === 'unhealthy' && (
              <InlineStatusBanner
                severity="warning"
                title="Health check is failing"
                detail={`Endpoint returned ${healthCheck.statusCode ?? 'no response'}. Your app may be experiencing issues.`}
                actions={[
                  ...(onRollback ? [{ label: 'Rollback to last healthy deploy', onClick: onRollback }] : []),
                  ...(vercelDeployUrl ? [{ label: 'View deployment logs', href: vercelDeployUrl }] : []),
                  ...(onManualCheck ? [{ label: 'Re-run health check', onClick: onManualCheck }] : []),
                ]}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
