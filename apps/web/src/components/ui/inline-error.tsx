'use client';

import Link from 'next/link';
import { AlertTriangle, RefreshCw, XCircle, CloudOff, Info, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface InlineErrorProps {
  message: string;
  detail?: string;
  onRetry?: () => void;
  retrying?: boolean;
  compact?: boolean;
  visible?: boolean;
  className?: string;
  recoveryUrl?: string;
  recoveryLabel?: string;
}

export function InlineError({ message, detail, onRetry, retrying, compact, visible = true, className, recoveryUrl, recoveryLabel }: InlineErrorProps) {
  const content = compact ? (
    <div role="alert" className={cn('flex items-center gap-2 p-3 rounded-lg bg-warning/5 border border-warning/10', className)}>
      <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0" />
      <p className="text-xs text-content-secondary">{message}</p>
      {onRetry && (
        <button
          onClick={onRetry}
          disabled={retrying}
          className="text-xs text-accent hover:underline ml-auto shrink-0 rounded px-1.5 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
        >
          {retrying ? 'Retrying...' : 'Retry'}
        </button>
      )}
    </div>
  ) : (
    <div role="alert" className={cn('flex flex-col items-center justify-center py-12 text-center gap-3', className)}>
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-tertiary">
        <AlertTriangle className="h-4.5 w-4.5 text-warning" />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium text-content-primary">{message}</p>
        {detail && <p className="text-xs text-content-tertiary">{detail}</p>}
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry} disabled={retrying}>
          <RefreshCw className={cn('h-3.5 w-3.5', retrying && 'animate-spin')} />
          Retry
        </Button>
      )}
      {recoveryUrl && (
        <Link href={recoveryUrl} className="text-sm text-accent hover:underline" aria-label={recoveryLabel || `Fix: ${message}`}>
          {recoveryLabel || 'View details'}
        </Link>
      )}
    </div>
  );

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          className="overflow-hidden"
        >
          {content}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

type Severity = 'critical' | 'warning' | 'degraded' | 'info';

interface InlineStatusBannerProps {
  severity: Severity;
  title: string;
  detail?: string;
  actions?: Array<{ label: string; onClick?: () => void; href?: string }>;
  dismissible?: boolean;
  dismissKey?: string;
  dismissTtlMs?: number;
  onDismiss?: () => void;
}

const severityConfig: Record<Severity, { bg: string; border: string; icon: typeof AlertTriangle; iconColor: string; role: 'alert' | 'status' }> = {
  critical: { bg: 'bg-danger/5', border: 'border-danger/20', icon: XCircle, iconColor: 'text-danger', role: 'alert' },
  warning: { bg: 'bg-warning/5', border: 'border-warning/20', icon: AlertTriangle, iconColor: 'text-warning', role: 'alert' },
  degraded: { bg: 'bg-surface-tertiary/50', border: 'border-edge', icon: CloudOff, iconColor: 'text-content-tertiary', role: 'status' },
  info: { bg: 'bg-accent/5', border: 'border-accent/20', icon: Info, iconColor: 'text-accent', role: 'status' },
};

export function InlineStatusBanner({ severity, title, detail, actions, dismissible, dismissKey, dismissTtlMs = 3600000, onDismiss }: InlineStatusBannerProps) {
  const shouldReduceMotion = useReducedMotion();
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!dismissKey || typeof window === 'undefined') return;
    const stored = localStorage.getItem(`banner-dismissed:${dismissKey}`);
    if (stored && Date.now() < Number(stored)) {
      setDismissed(true);
    }
  }, [dismissKey]);

  const config = severityConfig[severity];
  const Icon = config.icon;

  const handleDismiss = useCallback(() => {
    setDismissed(true);
    if (dismissKey) {
      localStorage.setItem(`banner-dismissed:${dismissKey}`, String(Date.now() + dismissTtlMs));
    }
    onDismiss?.();
  }, [dismissKey, dismissTtlMs, onDismiss]);

  if (dismissed) return null;

  return (
    <AnimatePresence>
      <motion.div
        role={config.role}
        aria-live={config.role === 'alert' ? 'assertive' : 'polite'}
        initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
        className={`rounded-lg border ${config.border} ${config.bg} p-4`}
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 shrink-0" aria-hidden="true">
            <Icon className={`w-4 h-4 ${config.iconColor}`} />
          </span>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-content-primary">{title}</p>
            {detail && <p className="text-xs text-content-secondary mt-1">{detail}</p>}
            {actions && actions.length > 0 && (
              <div className="flex items-center gap-3 mt-2">
                {actions.map((action) =>
                  action.href ? (
                    <a key={action.label} href={action.href} className="text-xs text-accent hover:underline font-medium">
                      {action.label}
                    </a>
                  ) : (
                    <button key={action.label} onClick={action.onClick} className="text-xs text-accent hover:underline font-medium">
                      {action.label}
                    </button>
                  ),
                )}
              </div>
            )}
          </div>
          {dismissible && (
            <button
              onClick={handleDismiss}
              aria-label="Dismiss notification"
              className="shrink-0 text-content-tertiary hover:text-content-secondary"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
