'use client';

import { useState, useRef, useEffect, useId } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { MoreHorizontal, Settings2, KeyRound, Activity, Unplug, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { StatusPulse } from '@/components/ui/status-pulse';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { formatRelativeFromEpoch } from '@/lib/format-time';
import { deriveHealthState, HEALTH_STATE_CONFIG } from '@/lib/health-state';
import type { ProviderInfo } from '@/lib/integration-providers';

interface HealthData {
  points: number[];
  eventsPerDay: number;
}

interface ConnectedCardProps {
  provider: ProviderInfo;
  healthStatus: boolean | null | undefined;
  healthData?: HealthData | null;
  healthLoading?: boolean;
  username?: string;
  repoCount?: number;
  canManage: boolean;
  checkedAt?: number;
  isRefreshing?: boolean;
  onConfigure: () => void;
  onUpdateCredentials: () => void;
  onViewHealth: () => void;
  onCheckNow?: () => void;
  onDisconnect: () => void;
}

function MiniSparkline({ points, className }: { points: number[]; className?: string }) {
  const id = useId();
  const prefersReducedMotion = useReducedMotion();
  if (points.length < 2) return null;
  const max = Math.max(...points);
  const min = Math.min(...points);
  const range = max - min || 1;
  const h = 32;
  const w = 120;
  const step = w / (points.length - 1);

  const path = points
    .map((v, i) => {
      const x = i * step;
      const y = h - ((v - min) / range) * (h - 4) - 2;
      return `${i === 0 ? 'M' : 'L'}${x},${y}`;
    })
    .join(' ');

  const areaPath = `${path} L${w},${h} L0,${h} Z`;

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className={cn('text-accent', className)}>
      <defs>
        <linearGradient id={`spark-fill-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.12" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#spark-fill-${id})`} />
      <motion.path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={prefersReducedMotion ? false : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.8, ease: [0.25, 0.46, 0.45, 0.94] }}
      />
    </svg>
  );
}

export function ConnectedCard({
  provider,
  healthStatus,
  healthData,
  healthLoading,
  username,
  repoCount,
  canManage,
  checkedAt,
  isRefreshing,
  onConfigure,
  onUpdateCredentials,
  onViewHealth,
  onCheckNow,
  onDisconnect,
}: ConnectedCardProps) {
  const prefersReducedMotion = useReducedMotion();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const syncStartRef = useRef<number | null>(null);
  const [syncTick, setSyncTick] = useState(0);

  useEffect(() => {
    if (isRefreshing) {
      syncStartRef.current = Date.now();
    } else {
      syncStartRef.current = null;
    }
  }, [isRefreshing]);

  useEffect(() => {
    if (!isRefreshing) return;
    const interval = setInterval(() => setSyncTick((t) => t + 1), 5_000);
    return () => clearInterval(interval);
  }, [isRefreshing]);

  void syncTick;
  const syncElapsed = syncStartRef.current ? Math.floor((Date.now() - syncStartRef.current) / 1000) : 0;
  const isSyncSlow = isRefreshing && syncElapsed > 15;

  useEffect(() => {
    if (!menuOpen) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [menuOpen]);

  const healthState = deriveHealthState(healthStatus, checkedAt ?? null);
  const { label: statusLabel, pulseStatus, badge: badgeVariant } = HEALTH_STATE_CONFIG[healthState];

  return (
    <motion.div
      whileHover={prefersReducedMotion ? undefined : { y: -2 }}
      transition={{ duration: 0.2, delay: 0.1 }}
      className="rounded-xl border border-accent/20 bg-accent/[0.02] p-5 transition-shadow duration-200 hover:shadow-lg hover:shadow-accent/5 h-full"
    >
      <div className="flex items-start justify-between mb-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-tertiary">
            <provider.icon className="h-5 w-5 text-content-primary" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-content-primary">{provider.name}</h3>
            {username && (
              <p className="text-2xs text-content-tertiary">
                {username}{repoCount !== undefined ? ` · ${repoCount} repos` : ''}
              </p>
            )}
          </div>
        </div>
        <Badge
          variant={badgeVariant as any}
          aria-label={`${provider.name} integration status: ${statusLabel}`}
        >
          <StatusPulse status={pulseStatus} size="sm" />
          <span className="ml-1">{statusLabel}</span>
        </Badge>
      </div>

      <span className="sr-only" aria-live="polite">
        {provider.name} status: {statusLabel}
      </span>

      {isSyncSlow && (
        <motion.p
          aria-live="polite"
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          className="text-2xs text-warning mt-1 mb-2"
        >
          Syncing is slower than usual. GitHub may be rate-limiting requests.
        </motion.p>
      )}

      {healthState === 'unverified' ? (
        <div className="mb-3 flex items-center gap-2 rounded-lg border border-dashed border-content-tertiary/30 bg-surface-tertiary/30 px-3 py-2.5" role="status" aria-label="Integration not yet verified">
          <div className="h-2 w-2 rounded-full border-2 border-content-tertiary flex-shrink-0" />
          <span className="text-2xs text-content-secondary flex-1">
            Awaiting first connection check
            <span className="block text-content-tertiary mt-0.5">Runs automatically within 30 minutes.</span>
          </span>
          {onCheckNow ? (
            <button
              onClick={() => onCheckNow()}
              disabled={isRefreshing}
              className="text-2xs font-medium text-accent hover:text-accent/80 transition-colors disabled:opacity-50"
            >
              {isRefreshing ? 'Checking...' : 'Verify connection'}
            </button>
          ) : (
            <span className="text-2xs text-content-tertiary italic">Auto-checks in ~30 min</span>
          )}
        </div>
      ) : (
        <div className="mb-3 h-8" title="Health trend">
          {healthLoading ? (
            <svg width={120} height={32} className="w-full animate-pulse opacity-30" aria-hidden>
              <path
                d="M0,16 Q15,12 30,16 T60,14 T90,18 T120,16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeDasharray="4 4"
                className="text-content-tertiary"
              />
            </svg>
          ) : healthData?.points ? (
            <MiniSparkline points={healthData.points} />
          ) : (
            <div className="h-8 flex items-center gap-2">
              <div className="flex-1 h-px border-t border-dashed border-content-tertiary/20" />
              <span className="text-[10px] text-content-tertiary whitespace-nowrap">Awaiting data</span>
            </div>
          )}
        </div>
      )}

      {/* Metadata */}
      <div className="flex items-center gap-3 mb-4 text-2xs text-content-tertiary">
        {checkedAt ? (
          <span>Verified {formatRelativeFromEpoch(checkedAt)}</span>
        ) : healthStatus === undefined ? null : (
          <span>Last verified: unknown</span>
        )}
        {healthData?.eventsPerDay ? (
          <>
            <span className="text-edge-secondary hidden sm:inline">&middot;</span>
            <span className="hidden sm:inline">{healthData.eventsPerDay.toLocaleString()} events/day</span>
          </>
        ) : null}
        {!checkedAt && healthStatus === undefined && (
          <>
            {provider.checksCount > 0 && <span>{provider.checksCount} checks</span>}
            {provider.checksCount > 0 && provider.actionsCount > 0 && <span className="text-edge-secondary">&middot;</span>}
            {provider.actionsCount > 0 && <span>{provider.actionsCount} actions</span>}
          </>
        )}
      </div>

      {/* Actions */}
      <div className="flex items-center gap-2">
        <Button variant="secondary" size="sm" onClick={onConfigure}>
          <Settings2 className="h-3.5 w-3.5" />
          Configure
        </Button>
        {canManage && (
          <Button variant="ghost" size="sm" onClick={onUpdateCredentials}>
            <KeyRound className="h-3.5 w-3.5" />
            Update Credentials
          </Button>
        )}

        <div className="relative ml-auto" ref={menuRef}>
          <button
            onClick={() => setMenuOpen(!menuOpen)}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-content-tertiary hover:bg-surface-tertiary transition-colors"
            aria-label={`More actions for ${provider.name}`}
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
          {menuOpen && (
            <div className="absolute right-0 top-full mt-1 z-20 w-44 rounded-lg border border-edge bg-surface-primary shadow-lg overflow-hidden">
              <button
                onClick={() => { setMenuOpen(false); onViewHealth(); }}
                className="flex w-full items-center gap-2 px-3 py-2.5 text-xs text-content-secondary hover:bg-surface-secondary transition-colors"
              >
                <Activity className="h-3.5 w-3.5" />
                View Health
              </button>
              {onCheckNow && (
                <button
                  onClick={() => { setMenuOpen(false); onCheckNow(); }}
                  disabled={isRefreshing}
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-xs text-content-secondary hover:bg-surface-secondary transition-colors disabled:opacity-50"
                  aria-label={`Refresh ${provider.name} health status`}
                >
                  <RefreshCw className={cn('h-3.5 w-3.5', isRefreshing && 'animate-spin')} />
                  {isRefreshing ? 'Checking...' : 'Check Now'}
                </button>
              )}
              {canManage && (
                <button
                  onClick={() => { setMenuOpen(false); onDisconnect(); }}
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-xs text-danger hover:bg-danger/5 transition-colors"
                >
                  <Unplug className="h-3.5 w-3.5" />
                  Disconnect
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}
